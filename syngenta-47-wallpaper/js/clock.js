// Local time (24-hour) and date, straight from the computer's clock.
(function () {
  'use strict';
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  const time = document.getElementById('time');
  const date = document.getElementById('date');
  const two = n => String(n).padStart(2, '0');

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function tick() {
    const d = new Date();
    set(time, two(d.getHours()) + ':' + two(d.getMinutes()));
    set(date, DAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()]);
    // Re-arm just after the next second; stays right through sleep, DST and clock changes.
    setTimeout(tick, 1005 - d.getMilliseconds());
  }
  tick();
})();
