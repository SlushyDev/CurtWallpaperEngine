// Start-up, frame pacing and Wallpaper Engine settings.
(function () {
  'use strict';
  const canvas = document.getElementById('scene');
  const clock = document.getElementById('clock');
  const settings = { flame: 1, lighting: 1, motion: 1, atmosphere: 1 };
  let fps = 60, scene = null, last = 0, due = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    if (now < due - 2) return;                       // honour Wallpaper Engine's FPS limit
    due = Math.max(due + 1000 / fps, now);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (scene) scene.render(dt);
  }

  function start() {
    Scene.create(canvas, settings).then(s => {
      scene = s;
      canvas.style.visibility = 'visible';
    }).catch(err => {
      console.warn('Animated layer unavailable, showing the still photograph.', err);
      canvas.style.visibility = 'hidden';
    });
  }

  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); scene = null; canvas.style.visibility = 'hidden'; });
  canvas.addEventListener('webglcontextrestored', start);

  window.wallpaperPropertyListener = {
    applyGeneralProperties(p) { if (p.fps) fps = Math.max(10, +p.fps.value || +p.fps || 60); },
    applyUserProperties(p) {
      for (const k of Object.keys(settings)) if (p[k]) settings[k] = p[k].value / 100;
      if (p.showclock) clock.classList.toggle('hidden', !p.showclock.value);
      if (p.clocksize) clock.style.setProperty('--clock-scale', p.clocksize.value / 100);
    }
  };

  start();
  requestAnimationFrame(frame);
})();
