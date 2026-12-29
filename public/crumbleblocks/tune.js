// Owner-only panel for trying animation lengths. Loaded only for ?tune URLs.

import { read, write } from './storage.js';

const KEY = 'crumbleblocks.tune.crumbleMs';

export function openTuningPanel({ initial, onChange, onPreview }) {
  const saved = Number(read(KEY));
  const panel = document.createElement('section');
  panel.className = 'tune';
  panel.innerHTML = `
    <h2>Tuning</h2>
    <small>Normal games save scores. Try games don't.</small>
    <label>Crumble time: <output></output> ms
      <input type="range" min="200" max="3000" step="50">
    </label>
    <div>
      <button type="button" data-rows="1">Try 1 line</button>
      <button type="button" data-rows="4">Try 4 lines</button>
    </div>`;
  const slider = panel.querySelector('input');
  const output = panel.querySelector('output');
  const apply = () => {
    output.textContent = slider.value;
    onChange(Number(slider.value));
  };
  slider.value = saved || initial;
  slider.addEventListener('input', apply);
  slider.addEventListener('change', () => {
    write(KEY, slider.value);
    slider.blur(); // hand the arrow keys back to the game
  });
  for (const button of panel.querySelectorAll('button')) {
    button.addEventListener('click', () => onPreview(Number(button.dataset.rows)));
  }
  document.body.append(panel);
  apply();
}
