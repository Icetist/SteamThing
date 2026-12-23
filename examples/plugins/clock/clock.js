// The file is the body of an async function that receives `steamthing`.
const box = document.createElement('div');
box.style.cssText = 'position:fixed;right:12px;bottom:8px;z-index:9999;font:12px sans-serif;color:#8b98a7;pointer-events:none';
document.body.append(box);
let timer;
const tick = () => {
  box.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  timer = setTimeout(tick, 60000 - (Date.now() % 60000)); // wake once a minute
};
tick();
return () => { clearTimeout(timer); box.remove(); }; // called when the plugin is turned off or edited
