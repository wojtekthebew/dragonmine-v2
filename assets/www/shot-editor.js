(() => {
  const $ = id => document.getElementById(id);
  const dialog = $('shotDialog'), canvas = $('shotCanvas'), ctx = canvas.getContext('2d');
  const work = document.createElement('canvas'), ink = work.getContext('2d');
  const clean = document.createElement('canvas'), cleanCtx = clean.getContext('2d');
  const tools = Array.from(dialog.querySelectorAll('[data-tool]'));
  const hints = {crop:'Drag around what you want to keep, then tap Apply crop.',cover:'Drag a box over the subtitles to hide them completely.',blur:'Drag a box over text to blur it. Use Cover if letters are still visible.',draw:'Draw over the words with an opaque brush.'};
  window._shotHistory = window._shotHistory || [];
  window._shotLastSrc = window._shotLastSrc || '';
  let history = [], tool = 'cover', drag = null, crop = null, generation = 0, backReady = true, backStatus = '', _shotSaving = false, _shotLoading = false, _ocrRunning = false, _openPickGen = null;
  const shotNoteOcrInitHtml = $('shotNoteOcr') ? $('shotNoteOcr').innerHTML : '';
  function backStatusText() {
    if (backStatus === 'loading') return 'Loading original image...';
    if (backStatus === 'mismatch') return 'Original image size does not match front image';
    return 'Could not load original unmasked image';
  }
  function fitCanvas() {
    const stage = canvas.parentElement;
    let padX = 0;
    if (stage && typeof getComputedStyle === 'function') {
      const cs = getComputedStyle(stage);
      padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    }
    const rawW = (stage && stage.clientWidth) ? (stage.clientWidth - padX) : 340;
    const maxW = Math.max(180, Math.floor(rawW));
    const vh = (window.visualViewport ? window.visualViewport.height : window.innerHeight) || 800;
    const vw = (window.visualViewport ? window.visualViewport.width : window.innerWidth) || 360;
    const maxH = Math.max(140, Math.round(vh * (vw >= 768 ? 0.58 : 0.44)));
    const sc = Math.min(maxW / Math.max(1, work.width), maxH / Math.max(1, work.height));
    canvas.style.width = Math.max(1, Math.round(work.width * sc)) + 'px';
    canvas.style.height = Math.max(1, Math.round(work.height * sc)) + 'px';
  }
  function syncControls() {
    const locked = !backReady || _shotSaving;
    tools.forEach(b => { b.disabled = locked; });
    canvas.style.pointerEvents = locked ? 'none' : '';
    canvas.style.opacity = locked ? '0.6' : '';
    if ($('shotBrushWrap')) $('shotBrushWrap').hidden = tool !== 'draw';
    if ($('shotWidth')) $('shotWidth').disabled = locked;
    if ($('shotCrop')) {
      $('shotCrop').hidden = tool !== 'crop';
      $('shotCrop').disabled = locked || !crop;
    }
    if ($('shotUse')) $('shotUse').disabled = locked || !!crop;
    if ($('shotUndo')) $('shotUndo').disabled = locked || (!history.length && !crop);
    if ($('shotBtmStrip')) $('shotBtmStrip').disabled = locked || (tool !== 'cover' && tool !== 'blur') || !!crop;
    if ($('shotNoteOcr')) $('shotNoteOcr').disabled = locked || _ocrRunning;
    if ($('shotNoteClear')) $('shotNoteClear').disabled = locked;
    if ($('shotNoteSend')) $('shotNoteSend').disabled = locked;
    if ($('shotNote')) $('shotNote').disabled = locked;
    if ($('shotCancel')) $('shotCancel').disabled = false;
    const hintEl = $('shotHint');
    if (hintEl) hintEl.textContent = backReady ? (hints[tool] || '') : backStatusText();
  }
  function render() {
    if (canvas.width !== work.width || canvas.height !== work.height) {
      canvas.width = work.width; canvas.height = work.height;
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    fitCanvas();
    ctx.drawImage(work,0,0);
    const r = drag && tool !== 'draw' ? rect(drag.start,drag.end) : crop;
    if (r && r.w && r.h) {
      ctx.fillStyle = '#d4af6a3b'; ctx.fillRect(r.x,r.y,r.w,r.h);
      ctx.strokeStyle = '#f4daa3'; ctx.lineWidth = Math.max(2,work.width/300);
      ctx.setLineDash([ctx.lineWidth*3,ctx.lineWidth*2]); ctx.strokeRect(r.x,r.y,r.w,r.h);
    }
    syncControls();
  }
  function select(t) {
    if (drag || !backReady || _shotSaving) return;
    tool=t; crop=null;
    tools.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===t)));
    render();
  }
  function backup() {
    return {
      work: ink.getImageData(0,0,work.width,work.height),
      clean: cleanCtx.getImageData(0,0,clean.width,clean.height)
    };
  }
  function remember(snapshot) {
    history.push(snapshot); if (history.length>10) history.shift();
  }
  function restore(s) {
    work.width=s.work.width; work.height=s.work.height; ink.putImageData(s.work,0,0);
    clean.width=s.clean.width; clean.height=s.clean.height; cleanCtx.putImageData(s.clean,0,0);
  }
  function point(e) {
    const b=canvas.getBoundingClientRect();
    if (!b.width || !b.height) return {x:0,y:0};
    return {x:Math.min(work.width,Math.max(0,Math.round((e.clientX-b.left)*work.width/b.width))),y:Math.min(work.height,Math.max(0,Math.round((e.clientY-b.top)*work.height/b.height)))};
  }
  function rect(a,b) {return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};}
  function stroke(a,b) {
    const size=Math.max(4,Number($('shotWidth').value)*work.width/Math.max(1,canvas.getBoundingClientRect().width));
    ink.strokeStyle=ink.fillStyle='#101510'; ink.lineWidth=size; ink.lineCap='round';
    ink.beginPath();
    if(a.x===b.x && a.y===b.y){ink.arc(b.x,b.y,size/2,0,Math.PI*2);ink.fill();}
    else {ink.moveTo(a.x,a.y);ink.lineTo(b.x,b.y);ink.stroke();}
  }
  function mask(r) {
    if(tool==='cover'){ink.fillStyle='#101510';ink.fillRect(r.x,r.y,r.w,r.h);return;}
    const sm=document.createElement('canvas');
    const factor=Math.max(10,Math.round(work.width/32));
    sm.width=Math.max(1,Math.round(r.w/factor));sm.height=Math.max(1,Math.round(r.h/factor));
    const sx=sm.getContext('2d');sx.imageSmoothingQuality='high';sx.drawImage(work,r.x,r.y,r.w,r.h,0,0,sm.width,sm.height);
    ink.save();ink.imageSmoothingEnabled=true;ink.drawImage(sm,0,0,sm.width,sm.height,r.x,r.y,r.w,r.h);ink.restore();
  }
  function applyNoteToSentences(quiet) {
    const note = $('shotNote');
    if (!note) return 0;
    const lines = note.value.split(String.fromCharCode(10)).map(s => s.trim()).filter(Boolean);
    if (!lines.length) { if (!quiet) toast('Sticky note is empty'); return 0; }
    const maxLines = (typeof MAX_SCENE_LINES === 'number' ? MAX_SCENE_LINES : 12);
    const prefs = (typeof getMinePrefs === 'function') ? getMinePrefs() : { splitClozes: false, mergeAdjacent: true };
    let added = 0;
    for (const line of lines) {
      const emptySlot = sentenceSlots.find(s => !s.text.trim());
      if (emptySlot) {
        emptySlot.text = line;
        emptySlot.clozedIdx = [];
        emptySlot.clozeGroups = {};
        emptySlot.activeGroup = 1;
        emptySlot.pinyin = autoPinyin(line);
        emptySlot.pinyinEdited = false;
        added++;
      } else if (sentenceSlots.length < maxLines) {
        sentenceSlots.push({ text: line, clozedIdx: [], clozeGroups: {}, activeGroup: 1, charMode: false, pinyin: autoPinyin(line), pinyinEdited: false, splitClozes: !!prefs.splitClozes, mergeAdjacent: prefs.mergeAdjacent !== false, hint: '', frontHint: false });
        added++;
      } else {
        break;
      }
    }
    renderSentences();
    note.value = '';
    if (window.v2SaveMineDraft) window.v2SaveMineDraft();
    if (!quiet) {
      if (added === 0) toast('Max ' + maxLines + ' lines per scene');
      else if (lines.length > added) toast('Added ' + added + ' of ' + lines.length + ' line(s) (max ' + maxLines + ')');
      else toast('Added ' + added + ' line(s) to Scene Sentences');
    }
    return added;
  }
  canvas.addEventListener('pointerdown',e=>{
    if(drag||!backReady||_shotSaving||e.button!==0)return;
    e.preventDefault();const p=point(e);crop=null;
    drag={id:e.pointerId,start:p,end:p,prior:tool==='draw'?backup():null};
    try{canvas.setPointerCapture(e.pointerId);}catch(_){}
    if(tool==='draw')stroke(p,p);render();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag||!backReady||_shotSaving||drag.id!==e.pointerId)return;
    const p=point(e);if(tool==='draw')stroke(drag.end,p);drag.end=p;render();
  });
  canvas.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!backReady||_shotSaving){if(drag.prior)restore(drag.prior);drag=null;render();return;}
    const p=point(e),r=rect(drag.start,p);
    if(tool==='draw'){stroke(drag.end,p);remember(drag.prior);}
    else if(r.w>=4&&r.h>=4){if(tool==='crop')crop=r;else{remember(backup());mask(r);}}
    drag=null;render();
  });
  function abortStroke(e){if(!drag||drag.id!==e.pointerId)return;if(drag.prior)restore(drag.prior);drag=null;render();}
  canvas.addEventListener('pointercancel',abortStroke);
  canvas.addEventListener('lostpointercapture',abortStroke);
  tools.forEach(b=>b.onclick=()=>select(b.dataset.tool));
  $('shotCrop').onclick=()=>{if(!backReady||_shotSaving||!crop||drag)return;const r=crop;remember(backup());restore({work:ink.getImageData(r.x,r.y,r.w,r.h),clean:cleanCtx.getImageData(r.x,r.y,r.w,r.h)});crop=null;select('cover');};
  $('shotUndo').onclick=()=>{if(!backReady||_shotSaving||drag)return;if(crop)crop=null;else if(history.length)restore(history.pop());render();};
  function maskBottom(mode){if(!backReady||_shotSaving||drag||crop)return;remember(backup());const h=Math.max(24,Math.round(work.height*0.22));const y=work.height-h;if(mode==='cover'){ink.fillStyle='#101510';ink.fillRect(0,y,work.width,h);}else{mask({x:0,y:y,w:work.width,h:h});}render();}
  if($('shotBtmStrip'))$('shotBtmStrip').onclick=()=>{if(!backReady||_shotSaving)return;if(tool==='cover'||tool==='blur')maskBottom(tool);};
  if ($('shotNoteClear')) $('shotNoteClear').onclick=()=>{if(!backReady||_shotSaving)return;$('shotNote').value='';};
  if ($('shotNoteOcr')) $('shotNoteOcr').onclick=async()=>{
    if(!backReady||_shotSaving||_ocrRunning||drag||crop)return;
    const b=$('shotNoteOcr'),o=shotNoteOcrInitHtml||b.innerHTML,ocrGen=generation;
    _ocrRunning=true;b.disabled=true;b.textContent='OCR...';
    try{
      const t=await window.runDragonOcr(clean,st=>{if(ocrGen===generation&&!dialog.hidden)b.textContent=st;},{subtitleOnly:false,hanziOnly:true});
      if(ocrGen!==generation||dialog.hidden)return;
      if(!t){toast('No Chinese text found');}
      else{const cur=$('shotNote').value.trim();$('shotNote').value=cur?(cur+String.fromCharCode(10)+t):t;toast('OCR done!');}
    }catch(e){
      if(ocrGen!==generation||dialog.hidden)return;
      toast('OCR error: '+(e&&e.message?e.message:e));
    }finally{
      if(ocrGen===generation){_ocrRunning=false;b.innerHTML=o;if(!dialog.hidden)render();}
    }
  };
  if ($('shotNoteSend')) $('shotNoteSend').onclick=()=>{if(!backReady||_shotSaving)return;applyNoteToSentences(false);};
  const close=()=>{
    generation++;_shotSaving=false;_shotLoading=false;_ocrRunning=false;_openPickGen=null;backReady=true;backStatus='';drag=null;crop=null;history=[];
    const ocrBtn=$('shotNoteOcr');if(ocrBtn&&shotNoteOcrInitHtml)ocrBtn.innerHTML=shotNoteOcrInitHtml;
    if(window._editingCardImgId){window._editingCardImgId='';[currentImageData,currentBackImageData,window._shotHistory,window._shotLastSrc]=window._shotDraft||['','',[],''];window._shotDraft=null;updateImagePreview();}
    dialog.hidden=true;document.body.classList.remove('shot-open');
    const qm=$('quickMineOverlay');
    if(qm&&!qm.hidden){
      if($('editShot'))$('editShot').focus();
      if(typeof window._flushPendingSharedText==='function')window._flushPendingSharedText();
    }
  };
  function warnShotMediaFallback(){
    if(typeof window._warnMediaFallback==='function')window._warnMediaFallback();
    else if(typeof toast==='function')toast('Image storage unavailable — keeping temporary inline copy');
  }
  $('shotUse').onclick=async()=>{
    if(drag||crop||_shotSaving||!backReady||window._savingScene)return;
    const saveGen=generation;
    const editingId=window._editingCardImgId;
    const isDraftMode=!editingId;
    const draftPickGen=isDraftMode?_openPickGen:null;
    const isStaleSave=()=>window._savingScene||(isDraftMode&&draftPickGen!==null&&typeof window._getImagePickGen==='function'&&window._getImagePickGen()!==draftPickGen);
    try{
      _shotSaving=true;
      render();
      if(isStaleSave()){close();return;}
      const frontD=work.toDataURL('image/jpeg',.88),backD=clean.toDataURL('image/jpeg',.88);
      const backDiff=backD!==frontD;
      let frontVal=frontD,backVal=backDiff?backD:'';
      if(window.DM_MEDIA&&typeof window.DM_MEDIA.putDataUrl==='function'){
        try{const fr=await window.DM_MEDIA.putDataUrl(frontD);if(fr&&fr.ref)frontVal=fr.ref;else warnShotMediaFallback();}catch(_){frontVal=frontD;warnShotMediaFallback();}
        if(saveGen!==generation||dialog.hidden||editingId!==window._editingCardImgId)return;
        if(isStaleSave()){close();return;}
        if(backDiff){
          try{const br=await window.DM_MEDIA.putDataUrl(backD);if(br&&br.ref)backVal=br.ref!==frontVal?br.ref:'';else warnShotMediaFallback();}catch(_){backVal=backD;warnShotMediaFallback();}
          if(saveGen!==generation||dialog.hidden||editingId!==window._editingCardImgId)return;
          if(isStaleSave()){close();return;}
        }
      }
      if(saveGen!==generation||dialog.hidden||editingId!==window._editingCardImgId)return;
      if(isStaleSave()){close();return;}
      if(editingId){
        const cards=loadCards(),c=cards.find(x=>x&&x.id===editingId);
        if(c){
          c.image=frontVal;c.backImage=backVal;c.exported=false;c.exportedDecks={reading:0,listening:0,speaking:0};
          if(!saveCards(cards))return;
          close();
          if(window.v2RecordActivity)window.v2RecordActivity('Edited scene image');
          refreshUI();
          if(window.scheduleMediaGc)window.scheduleMediaGc();
          toast('Scene image updated!');
          return;
        }
        close();return;
      }
      if($('shotNote')&&$('shotNote').value.trim()&&sentenceSlots.every(s=>!s.text.trim()))applyNoteToSentences(true);
      if(saveGen!==generation||dialog.hidden||editingId!==window._editingCardImgId)return;
      if(isStaleSave()){close();return;}
      currentImageData=frontVal;currentBackImageData=backVal;window._shotHistory=history.slice();window._shotLastSrc=currentImageData;
      updateImagePreview();if(window.v2SaveMineDraft)window.v2SaveMineDraft();if(window.scheduleMediaGc)window.scheduleMediaGc();close();
    }catch(e){
      let msg='Error';
      try{const m=e&&e.message;if(typeof m==='string'&&m)msg=m;}catch(_){}
      toast('Could not save image: '+msg);
      return;
    }finally{
      if(saveGen===generation){
        _shotSaving=false;
        if(!dialog.hidden){
          try{render();}catch(_){try{syncControls();}catch(__){const ub=$('shotUse');if(ub)ub.disabled=false;}}
        }
      }
    }
  };
  $('shotCancel').onclick=()=>{close();};
  const onShotResize=()=>{if(!dialog.hidden)fitCanvas();};
  window.addEventListener('resize',onShotResize);
  if(window.visualViewport&&window.visualViewport.addEventListener)window.visualViewport.addEventListener('resize',onShotResize);
  window._isShotBusy=()=>!dialog.hidden||_shotSaving||_shotLoading;
  window._closeShotIfOpen=()=>{if(!dialog.hidden||_shotLoading||window._editingCardImgId){close();return true;}return false;};document.addEventListener('keydown',e=>{if(e.key==='Escape')(window._closeModalIfOpen?window._closeModalIfOpen():window._closeShotIfOpen());});
  $('editShot').onclick=()=>{
    if(window._savingScene)return;
    if(!currentImageData){if(window._editingCardImgId)close();return;}
    const src=currentImageData, backSrc=currentBackImageData||currentImageData, editingCardId=window._editingCardImgId, n=++generation, img=new Image();
    const resolve=v=>(window.DM_MEDIA&&typeof window.DM_MEDIA.resolveUrl==='function')?window.DM_MEDIA.resolveUrl(v):(typeof v==='string'&&/^[\s\u0000-\u001f\u180e\u200b-\u200d\ufeff]*m[\t\n\r]*e[\t\n\r]*d[\t\n\r]*i[\t\n\r]*a[\t\n\r]*:/i.test(v)?'':(typeof v==='string'?v:''));
    const srcUrl=resolve(src), backUrl=resolve(backSrc);
    if(!srcUrl){close();toast('Could not open screenshot');return;}
    _openPickGen=(!editingCardId&&typeof window._getImagePickGen==='function')?window._getImagePickGen():null;
    _shotLoading=true;
    img.onload=()=>{
      if(n!==generation)return;
      if(window._savingScene){close();return;}
      if(editingCardId!==window._editingCardImgId)return;
      if(src!==currentImageData||(!editingCardId&&_openPickGen!==null&&typeof window._getImagePickGen==='function'&&window._getImagePickGen()!==_openPickGen)){close();return;}
      _shotLoading=false;
      const needsBack=!!(backSrc&&backSrc!==src);
      history=(!needsBack&&window._shotLastSrc&&src===window._shotLastSrc&&Array.isArray(window._shotHistory))?window._shotHistory.slice():[];
      drag=null;crop=null;_shotSaving=false;
      work.width=img.naturalWidth;work.height=img.naturalHeight;ink.drawImage(img,0,0);
      clean.width=img.naturalWidth;clean.height=img.naturalHeight;cleanCtx.drawImage(img,0,0);
      backReady=!needsBack;
      backStatus=needsBack?(backUrl?'loading':'missing'):'';
      tool='cover';
      tools.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool==='cover')));
      dialog.hidden=false;document.body.classList.add('shot-open');render();$('shotCancel').focus();
      if(needsBack){
        if(!backUrl){
          toast('Could not load original unmasked image');
        }else{
          const bi=new Image();
          const failBack=()=>{
            backReady=false;
            backStatus='error';
            render();
            toast('Could not load original unmasked image');
          };
          const isStaleBack=()=>{
            if(n!==generation||dialog.hidden||editingCardId!==window._editingCardImgId)return true;
            if(window._savingScene){close();return true;}
            if(!editingCardId&&_openPickGen!==null&&typeof window._getImagePickGen==='function'&&window._getImagePickGen()!==_openPickGen){close();return true;}
            return false;
          };
          bi.onload=()=>{
            if(isStaleBack())return;
            if(bi.naturalWidth===img.naturalWidth&&bi.naturalHeight===img.naturalHeight){
              history=[];
              work.width=img.naturalWidth;work.height=img.naturalHeight;ink.drawImage(img,0,0);
              clean.width=bi.naturalWidth;clean.height=bi.naturalHeight;cleanCtx.drawImage(bi,0,0);
              drag=null;crop=null;
              backReady=true;
              backStatus='';
              render();
            }else{
              backReady=false;
              backStatus='mismatch';
              render();
              toast('Original image size does not match front image');
            }
          };
          bi.onerror=()=>{
            if(isStaleBack())return;
            failBack();
          };
          try{bi.src=backUrl;}catch(_){if(isStaleBack())return;failBack();}
        }
      }
    };
    img.onerror=()=>{if(n!==generation)return;if(window._savingScene){close();return;}close();toast('Could not open screenshot');};
    try{img.src=srcUrl;}catch(_){close();toast('Could not open screenshot');return;}
  };
})();
