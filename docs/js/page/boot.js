(function(){
  document.addEventListener('submit',function(e){e.preventDefault();},true);
  var fill=document.getElementById('zbFill'),phase=document.getElementById('zbPhase'),err=document.getElementById('zbError'),box=document.getElementById('zellousBoot'),retryBtn=document.getElementById('zbRetry');
  retryBtn?.addEventListener('click',function(){location.reload();});
  var t0=performance.now(),events=[];
  function log(name,extra){events.push({t:+(performance.now()-t0).toFixed(1),name:name,extra:extra||null});}
  function setProgress(p,label){if(fill)fill.style.setProperty('--zb-progress',Math.max(0,Math.min(100,p))+'%');if(label&&phase)phase.textContent=label;log('progress',{p:p,label:label});}
  var failedOnce=false;function fail(msg){if(failedOnce)return;failedOnce=true;if(box)box.classList.add('errored');var retried=false;try{retried=sessionStorage.getItem('zellous-boot-retry')==='1';}catch(x){}
    if(err){err.textContent=msg+(retried?'':' Retrying once automatically…');if(retried){var btn=document.createElement('button');btn.type='button';btn.textContent='Reload';btn.className='zb-reload';btn.onclick=function(){try{sessionStorage.removeItem('zellous-boot-retry');}catch(x){}location.reload();};err.appendChild(btn);}}
    if(phase)phase.textContent='boot failed';log('error',{msg:msg});console.error('[zellous boot]',msg,events);
    if(!retried){try{sessionStorage.setItem('zellous-boot-retry','1');}catch(x){}setTimeout(function(){location.reload();},2500);}}
  function done(){if(!box)return;box.classList.add('gone');setTimeout(function(){box&&box.parentNode&&box.parentNode.removeChild(box);},250);log('done');}
  window.__boot={ progress:setProgress, fail:fail, done:done, events:events, t0:t0 };
  window.__boot._watchdog=setTimeout(function(){if(!window.appReady)fail('Took longer than 25s — check console for module load failures.');},25000);
  window.addEventListener('error',function(e){if(window.appReady)return;if(e&&e.message)fail(e.message);});
  window.addEventListener('unhandledrejection',function(e){if(window.appReady)return;var m=e&&e.reason&&(e.reason.message||String(e.reason));if(m)fail(m);});
  var lastRuntimeErrorToast=0;
  function reportRuntimeError(msg){
    if(!window.appReady||!window.ui||typeof window.ui.showToast!=='function')return;
    var now=Date.now();if(now-lastRuntimeErrorToast<5000)return;lastRuntimeErrorToast=now;
    window.ui.showToast('Something went wrong: '+(msg||'unknown error'),4000,'error');
  }
  window.addEventListener('error',function(e){if(!window.appReady)return;if(e&&e.message)reportRuntimeError(e.message);});
  window.addEventListener('unhandledrejection',function(e){if(!window.appReady)return;var m=e&&e.reason&&(e.reason.message||String(e.reason));if(m)reportRuntimeError(m);});
  // The deploy leaves a hint for every script in a template: asked for once something is on the screen.
  requestAnimationFrame(function(){setTimeout(function(){var h=document.getElementById('zbHints');if(h)document.head.appendChild(h.content);},0);});
  log('boot-html');
  setProgress(2,'starting');
})();
