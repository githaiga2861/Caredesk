// Reel-style intro: plays on every page load, then wipes up to reveal the site.
(() => {
  "use strict";
  const intro = document.getElementById("intro");
  if (!intro) return;
  const body = document.body;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { intro.remove(); body.classList.remove("intro-on"); return; }

  const $ = (id) => document.getElementById(id);
  const words = $("intro-words"), years = $("intro-years"), count = $("intro-count"), hello = $("intro-hello");
  const word = $("intro-word"), sub = $("intro-sub"), num = $("intro-num");
  const cv = $("intro-dots"), ctx = cv.getContext("2d");
  const GREEN = "#4fae2d", CREAM = "#f3f3ee";
  const timers = [];
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));
  let raf = 0, finished = false;

  // ---- dot grid (scene 2): density grows, one green dot glows
  let dpr = Math.min(devicePixelRatio || 1, 2), W = 0, H = 0;
  const size = () => { W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); addEventListener("resize", size);
  let gridStart = 0;
  const drawGrid = (t) => {
    const p = Math.min(1, (t - gridStart) / 1900);           // 0 → 1
    const gap = 64 - 50 * (p * p);                            // spacing shrinks: few dots → many
    const r = Math.max(1.2, gap * 0.16);
    ctx.clearRect(0, 0, W, H);
    const cols = Math.ceil(W / gap) + 1, rows = Math.ceil(H / gap) + 1;
    const ox = (W - (cols - 1) * gap) / 2, oy = (H - (rows - 1) * gap) / 2;
    const gc = Math.floor(cols * 0.62), gr = Math.floor(rows * 0.68);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const px = ox + x * gap, py = oy + y * gap;
      const green = x === gc && y === gr;
      ctx.beginPath(); ctx.fillStyle = green ? GREEN : CREAM;
      ctx.globalAlpha = green ? 1 : 0.9;
      ctx.arc(px, py, green ? r * 1.6 : r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    num.textContent = Math.round(8 * Math.min(1, p * 1.15));
    if (p < 1 || !finished) raf = requestAnimationFrame(drawGrid);
  };

  // ---- word swapper (scene 1)
  const WORDS = [["websites", "Premium web design"], ["apps", "For phone & desktop"], ["systems", "Data-heavy, built to scale"], ["brochures", "Graphic & print design"]];
  const swap = (i) => {
    word.classList.add("out");
    setTimeout(() => {
      word.textContent = WORDS[i][0]; sub.textContent = WORDS[i][1];
      word.classList.remove("out"); word.classList.add("in");
      void word.offsetWidth; word.classList.remove("in");
    }, 260);
  };

  const finish = () => {
    if (finished) return; finished = true;
    timers.forEach(clearTimeout); cancelAnimationFrame(raf);
    intro.classList.add("done");
    body.classList.remove("intro-on");
    window.dispatchEvent(new Event("intro:done"));
    setTimeout(() => intro.remove(), 1000);
  };

  // ---- timeline (~8s)
  at(80, () => words.classList.add("show"));
  at(1000, () => swap(1));
  at(1800, () => swap(2));
  at(2600, () => swap(3));
  at(3400, () => { words.classList.remove("show"); intro.classList.add("light"); years.classList.add("show"); });
  at(4900, () => { years.classList.remove("show"); intro.classList.remove("light"); count.classList.add("show"); gridStart = performance.now(); raf = requestAnimationFrame(drawGrid); });
  at(6800, () => { count.classList.remove("show"); cancelAnimationFrame(raf); ctx.clearRect(0, 0, W, H); intro.classList.add("light"); hello.classList.add("show"); });
  at(8200, finish);

  $("intro-skip").addEventListener("click", finish);
  addEventListener("keydown", (e) => { if (["Escape", "Enter", " "].includes(e.key)) finish(); }, { once: true });
  addEventListener("wheel", finish, { once: true, passive: true });
  intro.addEventListener("touchmove", finish, { once: true, passive: true });
})();
