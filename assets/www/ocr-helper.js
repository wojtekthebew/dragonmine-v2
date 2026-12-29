(function(){
  var workerPromise = null;
  var activeWorker = null;
  var activeOnStatus = null;
  var rejectActiveInit = null;
  var activeJobReject = null;
  var JOB_TIMEOUT_MS = 45000;
  var workerGeneration = 0;
  var jobQueue = Promise.resolve();

  function cleanChineseOcr(raw, hanziOnly) {
    var lines = String(raw || "")
      .replace(/([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])[^\S\r\n]+(?=[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])/g, "$1")
      .split(String.fromCharCode(10)).map(function(l){ return l.trim(); }).filter(Boolean);
    if (hanziOnly) {
      var hz = lines.filter(function(l){ return /[\u4e00-\u9fff]/.test(l); });
      lines = hz;
    }
    return lines.join(String.fromCharCode(10));
  }
  function fmtErr(err) {
    if (!err) return "Unknown OCR error";
    if (typeof err === "string") return err;
    if (err.message) return err.message;
    if (err.type) return "Worker " + err.type;
    try { return JSON.stringify(err); } catch (_) { return String(err); }
  }
  function resetWorker(expectedGen, err) {
    if (typeof expectedGen === "number" && expectedGen !== workerGeneration) return;
    workerGeneration++;
    var w = activeWorker;
    var initReject = rejectActiveInit;
    var jobReject = activeJobReject;
    activeWorker = null;
    workerPromise = null;
    rejectActiveInit = null;
    activeJobReject = null;
    if (w && typeof w.terminate === "function") {
      try { w.terminate(); } catch (_) {}
    }
    if (initReject) {
      try { initReject(err || new Error("OCR worker reset")); } catch (e) {}
    }
    if (jobReject) {
      try { jobReject(err || new Error("OCR worker reset")); } catch (e2) {}
    }
  }
  async function preprocessForOcr(imageSource, subtitleOnly) {
    if (!subtitleOnly || typeof document === "undefined" || !imageSource) return imageSource;
    function cropFrom(srcEl, w, h) {
      if (!w || !h) return imageSource;
      var yStart = Math.floor(h * 0.65);
      var cropH = Math.min(h, Math.max(40, h - yStart));
      if (yStart + cropH > h) yStart = Math.max(0, h - cropH);
      var scale = w < 1200 ? 2 : 1.5;
      if (w * scale > 2400) scale = 2400 / w;
      var cw = Math.max(1, Math.round(w * scale));
      var ch = Math.max(1, Math.round(cropH * scale));
      var cv = document.createElement("canvas");
      cv.width = cw; cv.height = ch;
      var ctx = cv.getContext("2d");
      ctx.drawImage(srcEl, 0, yStart, w, cropH, 0, 0, cw, ch);
      return cv.toDataURL("image/png");
    }
    if (typeof imageSource !== "string" && typeof imageSource.getContext === "function") {
      try { return cropFrom(imageSource, imageSource.width, imageSource.height); }
      catch (_) { return imageSource; }
    }
    return await new Promise(function(resolve) {
      var img = new Image();
      img.onload = function() {
        try { resolve(cropFrom(img, img.naturalWidth || img.width, img.naturalHeight || img.height)); }
        catch (_) { resolve(imageSource); }
      };
      img.onerror = function() { resolve(imageSource); };
      img.src = imageSource;
    });
  }
  async function getWorker() {
    if (!window.Tesseract) throw new Error("OCR engine not loaded");
    if (workerPromise) return workerPromise;
    var gen = ++workerGeneration;
    var aborted = false;
    var p = new Promise(function(resolve, reject) {
      rejectActiveInit = function(err) {
        if (aborted) return;
        aborted = true;
        var msg = fmtErr(err);
        if (gen === workerGeneration) {
          var w = activeWorker;
          activeWorker = null;
          workerPromise = null;
          rejectActiveInit = null;
          workerGeneration++;
          if (w && typeof w.terminate === "function") {
            try { w.terminate(); } catch (_) {}
          }
        }
        reject(new Error(msg));
      };
      var createPromise;
      try {
        var base = new URL("./ocr/", window.location.href).href;
        createPromise = window.Tesseract.createWorker("chi_sim", 1, {
          workerPath: base + "worker.min.js",
          corePath: base + "tesseract-core-lstm.wasm.js",
          langPath: base.slice(0, -1),
          gzip: true,
          workerBlobURL: false,
          logger: function(m) {
            if (activeOnStatus && m && m.status) {
              var pct = typeof m.progress === "number" ? " " + Math.round(m.progress * 100) + "%" : "";
              activeOnStatus(m.status + pct);
            }
          },
          errorHandler: function(err) {
            if (aborted || gen !== workerGeneration) return;
            if (rejectActiveInit) {
              rejectActiveInit(err);
            } else {
              resetWorker(gen, err);
            }
          }
        });
      } catch (syncErr) {
        rejectActiveInit(syncErr);
        return;
      }
      Promise.resolve(createPromise).then(function(w) {
        if (aborted || gen !== workerGeneration) {
          if (w && typeof w.terminate === "function") {
            try { w.terminate(); } catch (_) {}
          }
          return;
        }
        activeWorker = w;
        rejectActiveInit = null;
        resolve(w);
      }, function(err) {
        if (aborted || gen !== workerGeneration) return;
        if (rejectActiveInit) rejectActiveInit(err);
      });
    });
    if (!aborted && gen === workerGeneration) {
      workerPromise = p;
    }
    return p;
  }
  window.runDragonOcr = function(imageSource, onStatus, opts) {
    var runJob = async function() {
      activeOnStatus = typeof onStatus === "function" ? onStatus : null;
      var genBefore = -1;
      try {
        var worker = await getWorker();
        genBefore = workerGeneration;
        var src = await preprocessForOcr(imageSource, opts && opts.subtitleOnly);
        var res = await new Promise(function(resolve, reject) {
          var settled = false;
          var timer = null;
          function cleanup() {
            if (timer !== null) {
              clearTimeout(timer);
              timer = null;
            }
            if (activeJobReject === failJob) {
              activeJobReject = null;
            }
          }
          function failJob(err) {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err instanceof Error ? err : new Error(fmtErr(err)));
          }
          activeJobReject = failJob;
          timer = setTimeout(function() {
            failJob(new Error("OCR timed out after 45s"));
          }, JOB_TIMEOUT_MS);
          var recognizePromise;
          try {
            recognizePromise = worker.recognize(src);
          } catch (syncErr) {
            failJob(syncErr);
            return;
          }
          Promise.resolve(recognizePromise).then(function(r) {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(r);
          }, function(err) {
            failJob(err);
          });
        });
        return cleanChineseOcr(res && res.data ? res.data.text : "", opts && opts.hanziOnly);
      } catch (err) {
        if (genBefore === -1 || genBefore === workerGeneration) {
          resetWorker(genBefore === -1 ? workerGeneration : genBefore, err);
        }
        throw new Error(fmtErr(err));
      } finally {
        activeOnStatus = null;
      }
    };
    var p = jobQueue.then(runJob, runJob);
    jobQueue = p.then(function() {}, function() {});
    return p;
  };
})();
