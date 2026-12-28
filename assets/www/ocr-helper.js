(function(){
  var workerPromise = null;
  function cleanChineseOcr(raw, hanziOnly) {
    var lines = String(raw || "")
      .replace(/([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])\s+(?=[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])/g, "$1")
      .split(String.fromCharCode(10)).map(function(l){ return l.trim(); }).filter(Boolean);
    if (hanziOnly) {
      var hz = lines.filter(function(l){ return /[\u4e00-\u9fff]/.test(l); });
      if (hz.length) lines = hz;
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
  async function preprocessForOcr(imageSource, subtitleOnly) {
    if (!subtitleOnly || typeof document === "undefined") return imageSource;
    return await new Promise(function(resolve) {
      var img = new Image();
      img.onload = function() {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var yStart = Math.floor(h * 0.65);
          var cropH = Math.max(40, h - yStart);
          var scale = w < 1200 ? 2 : 1.5;
          var cw = Math.round(w * scale);
          var ch = Math.round(cropH * scale);
          var cv = document.createElement("canvas");
          cv.width = cw; cv.height = ch;
          var ctx = cv.getContext("2d");
          ctx.drawImage(img, 0, yStart, w, cropH, 0, 0, cw, ch);
          resolve(cv.toDataURL("image/png"));
        } catch (_) { resolve(imageSource); }
      };
      img.onerror = function() { resolve(imageSource); };
      img.src = imageSource;
    });
  }
  async function getWorker(onStatus) {
    if (!window.Tesseract) throw new Error("OCR engine not loaded");
    if (workerPromise) return workerPromise;
    workerPromise = (async function() {
      var base = new URL("./ocr/", window.location.href).href;
      return await window.Tesseract.createWorker("chi_sim", 1, {
        workerPath: base + "worker.min.js",
        corePath: base + "tesseract-core-lstm.wasm.js",
        langPath: base.slice(0, -1),
        gzip: true,
        workerBlobURL: false,
        logger: function(m) {
          if (onStatus && m && m.status) {
            var pct = typeof m.progress === "number" ? " " + Math.round(m.progress * 100) + "%" : "";
            onStatus(m.status + pct);
          }
        }
      });
    })().catch(function(err) { workerPromise = null; throw new Error(fmtErr(err)); });
    return workerPromise;
  }
  window.runDragonOcr = async function(imageSource, onStatus, opts) {
    try {
      var worker = await getWorker(onStatus);
      var src = await preprocessForOcr(imageSource, opts && opts.subtitleOnly);
      var res = await worker.recognize(src);
      return cleanChineseOcr(res && res.data ? res.data.text : "", opts && opts.hanziOnly);
    } catch (err) {
      throw new Error(fmtErr(err));
    }
  };
})();
