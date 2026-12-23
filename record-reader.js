const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const asset = value => /^assets\/[a-zA-Z0-9_./-]+$/.test(value || '') && !value.includes('..') ? value : '';
const unique = values => [...new Set(values.filter(Boolean))];

export function pagesFor(entry, media, sources) {
  const item = entry.type === 'media' ? media.find(item => item.id === entry.id) : null;
  const source = sources.get(entry.type === 'source' ? entry.id : item?.sourceId);
  const pages = [
    ...(item ? [{src:item.fullSrc || item.src,title:item.title}] : []),
    ...(source?.reading?.images || []),
    ...(entry.type === 'source' ? media.filter(item => item.sourceId === entry.id).map(item => ({src:item.fullSrc || item.src,title:item.title})) : [])
  ];
  return pages.filter((page, i) => asset(page.src) && pages.findIndex(other => other.src === page.src) === i);
}

export function citationText(source) {
  return [source.title, source.type, source.detail, source.url].filter(Boolean).join('\n');
}

export function createRecordReader({dialog, content, sources, media, people, nameOf, relationship, onPerson, onToast}) {
  let entry = null, history = [], sequence = 0, natural = {width:0,height:0}, pointers = new Map(), gesture = null;
  const byId = id => dialog.querySelector('#' + id);
  const currentPages = () => pagesFor(entry, media(), sources());

  function rememberView() {
    if (!entry) return;
    const viewport = byId('reader-image-viewport');
    if (viewport?.getClientRects().length) { entry.left = viewport.scrollLeft; entry.top = viewport.scrollTop; }
    const reading = byId('reader-reading-panel');
    if (reading?.getClientRects().length) entry.readingTop = reading.scrollTop;
  }
  function open(next) {
    const exists = next.type === 'media' ? media().some(item => item.id === next.id) : sources().has(next.id);
    if (!exists) return;
    if (dialog.open && entry) { rememberView(); history.push({...entry}); }
    else history = [];
    entry = {page:0,rotation:0,zoom:null,pane:next.type === 'source' ? 'reading' : 'document',...next};
    render();
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('reader-open');
    dialog.querySelector('#media-close').focus({preventScroll:true});
    prepareImage();
    byId('reader-reading-panel').scrollTop = entry.readingTop || 0;
  }
  function back() {
    if (!history.length) return;
    entry = history.pop(); render(); prepareImage(); byId('reader-reading-panel').scrollTop = entry.readingTop || 0;
  }
  function close() { if (dialog.open) dialog.close(); }

  function recordedDetailMarkup({person,event}) {
    // A census can prove someone was alive in a year without dating their death.
    const livingYear = event.type === 'Death' && /^(\d{4}) or later$/i.exec(event.date || '');
    const label = livingYear ? 'Last known living' : event.type;
    const value = livingYear ? livingYear[1] : [event.date,event.place].filter(Boolean).join(' · ');
    const description = livingYear ? 'The record shows them alive in this year. Their death date has not been found.' : event.description;
    return `<div><dt>${escape(nameOf(person))} · ${escape(label)}</dt><dd>${escape(value)}${description ? `<span class="reader-event-description">${escape(description)}</span>` : ''}</dd></div>`;
  }

  function render() {
    sequence++; pointers.clear(); gesture = null; natural = {width:0,height:0};
    const item = entry.type === 'media' ? media().find(item => item.id === entry.id) : null;
    const source = sources().get(entry.type === 'source' ? entry.id : item?.sourceId);
    const pages = currentPages();
    entry.page = Math.min(entry.page, Math.max(0, pages.length - 1));
    const page = pages[entry.page];
    if (!page) entry.pane = 'reading';
    const title = item?.title || source?.title || 'Family record';
    const ids = item?.personIds || [...people().values()].filter(person => person.sourceIds?.includes(source?.id)).map(person => person.id);
    const related = unique(ids).map(id => people().get(id)).filter(Boolean);
    const events = related.flatMap(person => (person.events || []).filter(event => event.sourceIds?.includes(source?.id) && (event.date || event.place || event.description)).map(event => ({person,event})));
    const summary = item?.description || item?.caption || source?.reading?.summary || source?.detail || 'This citation is preserved with the family profiles it supports.';
    const sourceIds = unique([item?.sourceId, ...(item?.sourceIds || [])]);
    const extraNotes = source?.reading?.details || [];
    const sourceButtons = sourceIds.map(id => sources().get(id)).filter(Boolean).map(s => `<button type="button" class="reader-source-link" data-reader-source="${escape(s.id)}">Read citation: ${escape(s.title)}</button>`).join('');
    content.innerHTML = `<header id="reader-header"><div><p class="eyebrow">${escape(item ? item.kind === 'photo' ? 'Family photograph' : item.kind === 'place' ? 'A place in our story' : 'Original record' : source?.type || 'Source notes')}</p><h2 id="reader-title">${escape(title)}</h2>${item?.dateLabel || item?.year ? `<p class="reader-subtitle">${escape(item.dateLabel || item.year)}</p>` : ''}</div></header>
      <div id="reader-tabs" class="reader-tabs" role="group" aria-label="Record view" ${!page ? 'hidden' : ''}><button type="button" data-reader-view="document" aria-pressed="${entry.pane === 'document'}">Record image</button><button type="button" data-reader-view="reading" aria-pressed="${entry.pane === 'reading'}">Read notes</button></div>
      <div id="reader-toolbar" role="toolbar" aria-label="Document controls" ${!page ? 'hidden' : ''}>
        <div class="reader-zoom-controls"><button id="reader-zoom-out" type="button" aria-label="Zoom out">−</button><output id="reader-zoom-level" aria-live="polite">Fitting…</output><button id="reader-zoom-in" type="button" aria-label="Zoom in">+</button></div>
        <details class="reader-image-tools">
          <summary>Image tools</summary>
          <div class="reader-image-actions"><button id="reader-fit" type="button">Fit width</button><button id="reader-fit-page" type="button">Whole page</button><button id="reader-actual" type="button">Actual size</button><button id="reader-rotate" type="button">Rotate</button></div>
        </details>
        ${pages.length > 1 ? `<div class="reader-page-controls"><button type="button" data-reader-page="-1" aria-label="Previous page" ${entry.page === 0 ? 'disabled' : ''}>Previous</button><span role="status"><span class="sr-only">Saved page </span>${entry.page + 1} of ${pages.length}</span><button type="button" data-reader-page="1" aria-label="Next page" ${entry.page === pages.length - 1 ? 'disabled' : ''}>Next</button></div>` : ''}
      </div>
      <div id="reader-layout" data-reader-pane="${entry.pane}" class="${!page ? 'reader-no-image' : ''}">
        <section id="reader-document" aria-label="Saved record image" ${!page ? 'hidden' : ''}><div class="reader-image-hint">Use + to enlarge. Drag to move around the page; pinch on a touch screen.</div><div id="reader-image-viewport" tabindex="0" role="region" aria-label="Zoomable record image. Plus and minus zoom; zero fits the width; arrow keys scroll."><div id="reader-image-stage">${page ? `<img id="reader-image" src="${escape(asset(page.src))}" alt="${escape(page.title || title)}" draggable="false">` : ''}</div></div><p class="reader-page-caption">${escape(page?.title || '')}${page?.page ? ` · ${escape(page.page)}` : ''}</p></section>
        <section id="reader-reading-panel" aria-label="Readable record notes"><div class="reader-reading-copy"><p class="eyebrow">Readable notes</p><h3>${item ? 'What this record tells us' : 'About this source'}</h3><p>${escape(summary)}</p>${item?.caption && item.description && item.caption !== item.description ? `<p>${escape(item.caption)}</p>` : ''}
          ${page?.page ? `<p class="reader-saved-page"><strong>Saved image</strong> · ${escape(page.page)}</p>` : ''}
          ${extraNotes.length ? `<ul class="reader-facts">${extraNotes.map(note => `<li>${escape(note)}</li>`).join('')}</ul>` : ''}
          ${!page ? '<p class="reader-availability">A record image has not been added for this citation. These are the preserved source details and research notes.</p>' : '<p class="reader-availability">These notes summarize the record; the saved image preserves the original wording.</p>'}
          ${events.length ? `<h3>Recorded details</h3><dl class="reader-record-facts">${events.map(recordedDetailMarkup).join('')}</dl>` : ''}
          ${related.length ? `<h3>Connected family</h3><div class="reader-related">${related.map(person => `<button type="button" data-reader-person="${escape(person.id)}"><strong>${escape(nameOf(person))}</strong><span>${escape(relationship(person.id))}</span></button>`).join('')}</div>` : ''}
          ${item?.credit || item?.license ? `<h3>Image credit</h3><p>${escape(item.credit || '')}</p>${item.license ? `<p>${escape(item.license)}</p>` : ''}${item.licenseUrl ? `<p class="reader-address">License address: ${escape(item.licenseUrl)}</p>` : ''}` : ''}
          ${source ? `<h3>Citation</h3><p><strong>${escape(source.title)}</strong></p><p>${escape(source.type || '')}</p>${source.detail && source.detail !== summary ? `<p>${escape(source.detail)}</p>` : ''}<button type="button" class="secondary-button" data-reader-copy="${escape(source.id)}">Copy citation</button><p id="reader-copy-status" role="status" aria-live="polite"></p>` : ''}
          ${item && sourceButtons ? `<div class="reader-source-buttons">${sourceButtons}</div>` : ''}
          ${source?.url || item?.sourceUrl ? `<details class="reader-source-address"><summary>Source address</summary><p class="reader-address">${escape(source?.url || item.sourceUrl)}</p><p class="muted">The citation and saved pages stay open here.</p></details>` : ''}
        </div></section>
      </div>`;
    dialog.setAttribute('aria-labelledby','reader-title');
    dialog.querySelector('#reader-back').hidden = !history.length;
    bindImage();
  }

  function imageReady() {
    const image = byId('reader-image');
    if (!image?.naturalWidth) return;
    natural = {width:image.naturalWidth,height:image.naturalHeight};
    if (entry.zoom === null) fit('width'); else draw();
    const viewport = byId('reader-image-viewport');
    if (entry.left || entry.top) { viewport.scrollLeft = entry.left || 0; viewport.scrollTop = entry.top || 0; }
  }
  function prepareImage() {
    const image = byId('reader-image');
    if (!image) return;
    const renderSequence = sequence;
    image.addEventListener('load', () => { if (sequence === renderSequence) imageReady(); },{once:true});
    image.addEventListener('error', () => { if (sequence === renderSequence) {byId('reader-zoom-level').textContent='—';byId('reader-image-stage').innerHTML='<div class="reader-image-error" role="status"><strong>The record image could not load</strong><p>You can still read its notes and citation.</p><button type="button" class="secondary-button" data-reader-retry="true">Try the image again</button></div>';} },{once:true});
    if (image.complete && image.naturalWidth) imageReady();
  }
  function draw() {
    const viewport = byId('reader-image-viewport'), stage = byId('reader-image-stage'), image = byId('reader-image');
    if (!image || !natural.width || !viewport.clientWidth) return;
    const zoom = entry.zoom || 1, turned = entry.rotation % 180 !== 0;
    const width = natural.width * zoom, height = natural.height * zoom;
    const stageWidth = Math.max(viewport.clientWidth - 2, turned ? height : width), stageHeight = Math.max(viewport.clientHeight - 2, turned ? width : height);
    stage.style.width = `${stageWidth}px`; stage.style.height = `${stageHeight}px`;
    image.style.cssText = `position:absolute;width:${width}px;height:${height}px;max-width:none;left:${(stageWidth-width)/2}px;top:${(stageHeight-height)/2}px;transform:rotate(${entry.rotation}deg);transform-origin:center;`;
    byId('reader-zoom-level').textContent = `${Math.round(zoom * 100)}%`;
    byId('reader-zoom-out').disabled = zoom <= .02;
    byId('reader-zoom-in').disabled = zoom >= 6;
  }
  function fit(mode) {
    const viewport = byId('reader-image-viewport');
    if (!viewport || !natural.width || !viewport.clientWidth) return;
    const turned = entry.rotation % 180 !== 0, width = turned ? natural.height : natural.width, height = turned ? natural.width : natural.height;
    entry.zoom = Math.max(.001,Math.min(2,(viewport.clientWidth - 32)/width,mode === 'page' ? (viewport.clientHeight - 32)/height : 2));
    entry.left = 0; entry.top = 0; draw(); viewport.scrollLeft = 0; viewport.scrollTop = 0;
  }
  function zoomTo(next, x, y) {
    const viewport = byId('reader-image-viewport'); if (!viewport || !natural.width) return;
    const previous = entry.zoom || 1, anchorX = x ?? viewport.clientWidth/2, anchorY = y ?? viewport.clientHeight/2;
    const ratio = Math.max(.02,Math.min(6,next))/previous;
    const left = (viewport.scrollLeft + anchorX)*ratio-anchorX, top = (viewport.scrollTop + anchorY)*ratio-anchorY;
    entry.zoom = Math.max(.02,Math.min(6,next)); draw(); viewport.scrollLeft=left;viewport.scrollTop=top;
  }
  function setPane(pane) {
    rememberView();
    entry.pane = pane;
    byId('reader-layout').dataset.readerPane = pane;
    content.querySelectorAll('[data-reader-view]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.readerView===pane)));
    if (pane === 'document') { if (entry.zoom === null) fit('width'); else draw(); byId('reader-image-viewport').scrollLeft=entry.left||0;byId('reader-image-viewport').scrollTop=entry.top||0; }
    if (pane === 'reading') byId('reader-reading-panel').scrollTop = entry.readingTop || 0;
  }
  function bindImage() {
    const viewport = byId('reader-image-viewport'); if (!viewport) return;
    viewport.addEventListener('wheel',event=>{if(event.ctrlKey){event.preventDefault();const rect=viewport.getBoundingClientRect();zoomTo((entry.zoom||1)*Math.exp(-event.deltaY*.006),event.clientX-rect.left,event.clientY-rect.top);}}, {passive:false});
    viewport.addEventListener('dblclick',()=>{if((entry.zoom||1)<.9)zoomTo(1);else fit('width');});
    viewport.addEventListener('keydown',event=>{
      if(['+','=','-','0','r','R'].includes(event.key)){event.preventDefault();if(event.key==='0')fit('width');else if(event.key.toLowerCase()==='r'){entry.rotation=(entry.rotation+90)%360;fit('page');}else zoomTo((entry.zoom||1)*(event.key==='-'?.8:1.25));}
    });
    viewport.addEventListener('pointerdown',event=>{
      if(event.button!==0)return; pointers.set(event.pointerId,{x:event.clientX,y:event.clientY}); viewport.setPointerCapture(event.pointerId);
      const positions=[...pointers.values()];
      gesture=positions.length===2?{distance:Math.hypot(positions[0].x-positions[1].x,positions[0].y-positions[1].y),zoom:entry.zoom||1}:{x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
      viewport.classList.add('is-panning');
    });
    viewport.addEventListener('pointermove',event=>{
      if(!pointers.has(event.pointerId)||!gesture)return;pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});const positions=[...pointers.values()];
      if(positions.length===2&&gesture.distance){const distance=Math.hypot(positions[0].x-positions[1].x,positions[0].y-positions[1].y);const rect=viewport.getBoundingClientRect();zoomTo(gesture.zoom*distance/gesture.distance,(positions[0].x+positions[1].x)/2-rect.left,(positions[0].y+positions[1].y)/2-rect.top);}
      else if(positions.length===1&&gesture.x!==undefined){viewport.scrollLeft=gesture.left+gesture.x-event.clientX;viewport.scrollTop=gesture.top+gesture.y-event.clientY;}
    });
    const stop=event=>{pointers.delete(event.pointerId);const remaining=[...pointers.values()];gesture=remaining.length===1?{x:remaining[0].x,y:remaining[0].y,left:viewport.scrollLeft,top:viewport.scrollTop}:null;if(!remaining.length)viewport.classList.remove('is-panning');};
    viewport.addEventListener('pointerup',stop);viewport.addEventListener('pointercancel',stop);viewport.addEventListener('lostpointercapture',stop);
  }

  content.addEventListener('click',async event=>{
    const button=event.target.closest('button');if(!button||!entry)return;
    if(button.dataset.readerView)return setPane(button.dataset.readerView);
    if(button.dataset.readerRetry){render();prepareImage();return;}
    if(button.dataset.readerSource)return open({type:'source',id:button.dataset.readerSource});
    if(button.dataset.readerPerson){close();return onPerson(button.dataset.readerPerson);}
    if (button.dataset.readerPage) {
      const step = button.dataset.readerPage;
      Object.assign(entry, {page:entry.page + Number(step),zoom:null,rotation:0,left:0,top:0});
      render();
      prepareImage();
      const available = content.querySelector(`[data-reader-page="${step}"]:not(:disabled)`) || content.querySelector('[data-reader-page]:not(:disabled)');
      available?.focus({preventScroll:true});
      return;
    }
    if(button.dataset.readerCopy){const source=sources().get(button.dataset.readerCopy);try{await navigator.clipboard.writeText(citationText(source));byId('reader-copy-status').textContent='Citation copied.';}catch{const text=document.createElement('textarea');text.readOnly=true;text.value=citationText(source);text.className='reader-copy-text';text.setAttribute('aria-label','Citation text to copy');button.after(text);text.focus();text.select();}return;}
    if(button.id==='reader-zoom-in')return zoomTo((entry.zoom||1)*1.25);
    if(button.id==='reader-zoom-out')return zoomTo((entry.zoom||1)*.8);
    const tools = button.closest('.reader-image-tools');
    if (tools) {
      tools.open = false;
      tools.querySelector('summary').focus({preventScroll:true});
    }
    if(button.id==='reader-fit')return fit('width');
    if(button.id==='reader-fit-page')return fit('page');
    if(button.id==='reader-actual')return zoomTo(1);
    if(button.id==='reader-rotate'){entry.rotation=(entry.rotation+90)%360;fit('page');}
  });
  dialog.querySelector('#media-close').addEventListener('click',close);
  dialog.querySelector('#reader-back').addEventListener('click',back);
  dialog.addEventListener('close',()=>{if(dialog.open)return;entry=null;history=[];sequence++;pointers.clear();document.body.classList.remove('reader-open');});
  window.addEventListener('resize',()=>{if(dialog.open&&entry){if(entry.zoom===null)fit('width');else draw();}});
  return {openMedia:id=>open({type:'media',id}),openSource:(id,imageSrc)=>{
    const page = imageSrc ? pagesFor({type:'source',id},media(),sources()).findIndex(page=>page.src===imageSrc) : -1;
    open({type:'source',id,...(page>=0 ? {page,pane:'document'} : {})});
  },close};
}
