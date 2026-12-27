// The offline copy is made from this list; the browser keeps only 250 entries unless asked, and the app loads more.
performance.setResourceTimingBufferSize(4000);
(function(){try{var t=localStorage.getItem('zellous-theme');if(t==='light')document.documentElement.setAttribute('data-theme','light');else document.documentElement.setAttribute('data-theme','ink');}catch(e){}})();
(function(){var q=new URLSearchParams(location.search);if(q.get('embed')!=='1')return;var h=document.documentElement;h.setAttribute('data-embed','');var t=q.get('theme');if(t)h.setAttribute('data-theme',t==='light'?'light':'ink');})();
