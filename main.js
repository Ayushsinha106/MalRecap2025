const CLIENT_ID = import.meta.env.VITE_MAL_CLIENT_ID;
const CORS_PROXY = "https://cors-anywhere-mn0f.onrender.com/";
const DEFAULT_YEAR = 2026;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// Set once per successful "Generate", so the dashboard, modals, recap and
// download always describe the same user and year.
let STATE = null;

const $ = (id) => document.getElementById(id);

/* ---------- small helpers ---------- */
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const title = (a) => a.node.title;
const poster = (a, size = "medium") =>
  a.node.main_picture?.[size] || a.node.main_picture?.medium || "";
const scoreOf = (a) => a.list_status.score || 0;
const inYear = (date, year) => !!date && date.startsWith(String(year));
const average = (nums) =>
  nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : 0;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Only full YYYY-MM-DD dates can be used for day counts (MAL allows partial ones).
const fullDate = (d) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d || "") ? new Date(`${d}T00:00:00Z`) : null;

/* ---------- events ---------- */
$("generateBtn").addEventListener("click", startProcess);
["username", "year"].forEach((id) =>
  $(id).addEventListener("keydown", (e) => e.key === "Enter" && startProcess()),
);
$("listBtn").addEventListener("click", () => openModal("list"));
$("calendarBtn").addEventListener("click", () => openModal("calendar"));
$("closeBtn").addEventListener("click", closeModal);
$("downloadBtn").addEventListener("click", downloadRecap);
$("mainModal").addEventListener("click", (e) => {
  if (e.target === $("mainModal")) closeModal();
});
document.addEventListener("keydown", (e) => e.key === "Escape" && closeModal());
$("year-display").textContent = DEFAULT_YEAR;

async function startProcess() {
  const username = $("username").value.trim();
  const year = Number($("year").value) || DEFAULT_YEAR;
  if (!username) return alert("Enter username");
  if (year < 1960 || year > 2100) return alert("Enter a valid year");

  $("loading").style.display = "block";
  $("dashboard").style.display = "none";
  $("generateBtn").disabled = true;

  try {
    const allAnime = await fetchUserList(username);

    // The recap is based on START date only.
    const yearAnime = allAnime.filter((a) =>
      inYear(a.list_status.start_date, year),
    );
    if (!yearAnime.length)
      throw new Error(`No anime found starting in ${year}`);

    // Finished this year but started earlier: shown in the calendar, not in stats.
    const carryOvers = allAnime.filter(
      (a) =>
        inYear(a.list_status.finish_date, year) &&
        !inYear(a.list_status.start_date, year),
    );

    const stats = processStats(yearAnime, carryOvers, year);
    STATE = { username, year, anime: yearAnime, carryOvers, stats };
    updateUI();
  } catch (err) {
    alert(err.message);
  } finally {
    $("loading").style.display = "none";
    $("generateBtn").disabled = false;
  }
}

async function fetchUserList(username) {
  let list = [];
  const fields =
    "list_status,genres,studios,mean,average_episode_duration,start_season,num_list_users,source";
  let url = `${CORS_PROXY}https://api.myanimelist.net/v2/users/${encodeURIComponent(username)}/animelist?fields=${fields}&limit=500&nsfw=true`;
  while (url) {
    const res = await fetch(url, { headers: { "X-MAL-CLIENT-ID": CLIENT_ID } });
    if (res.status === 404) throw new Error("User not found on MyAnimeList");
    if (res.status === 403)
      throw new Error("This user's anime list is private");
    if (!res.ok) throw new Error(`API Error (${res.status})`);
    const data = await res.json();
    list = list.concat(data.data);
    url = data.paging?.next ? CORS_PROXY + data.paging.next : null;
  }
  return list;
}

/* ---------- stats ---------- */
function topEntries(counts, n = 5) {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n);
}

function processStats(data, carryOvers, year) {
  let eps = 0,
    sec = 0;
  const genres = {},
    studios = {},
    sources = {};
  const startedPerMonth = Array(12).fill(0);
  const finishedPerMonth = Array(12).fill(0);

  data.forEach(({ node: n, list_status: s }) => {
    const watched = s.num_episodes_watched || 0;
    eps += watched;
    sec += watched * (n.average_episode_duration || 1440);

    const month = Number(s.start_date.split("-")[1]);
    if (month) startedPerMonth[month - 1]++;

    n.genres?.forEach((g) => (genres[g.name] = (genres[g.name] || 0) + 1));
    n.studios?.forEach(
      (st) => (studios[st.name] = (studios[st.name] || 0) + 1),
    );
    if (n.source) sources[n.source] = (sources[n.source] || 0) + 1;
  });

  [...data, ...carryOvers].forEach(({ list_status: s }) => {
    if (!inYear(s.finish_date, year)) return;
    const month = Number(s.finish_date.split("-")[1]);
    if (month) finishedPerMonth[month - 1]++;
  });

  const rated = data.filter((a) => scoreOf(a) > 0);
  const bestScore = rated.reduce((m, a) => Math.max(m, scoreOf(a)), 0);
  // Every title sharing the best score (all the 10s, or all the 9s if no 10s).
  const favorites = rated
    .filter((a) => scoreOf(a) === bestScore)
    .sort((a, b) => (b.node.mean || 0) - (a.node.mean || 0));

  const scoreSpread = Array(10).fill(0);
  rated.forEach((a) => scoreSpread[scoreOf(a) - 1]++);

  const stats = {
    total: data.length,
    episodes: eps,
    hours: Math.round(sec / 3600),
    days: (sec / 86400).toFixed(1),
    avg: rated.length ? average(rated.map(scoreOf)).toFixed(2) : "–",
    completed: data.filter((a) => a.list_status.status === "completed").length,
    dropped: data.filter((a) => a.list_status.status === "dropped").length,
    genres: topEntries(genres),
    studios: topEntries(studios),
    genreCount: Object.keys(genres).length,
    sources: topEntries(sources, 1),
    startedPerMonth,
    finishedPerMonth,
    scoreSpread,
    bestScore,
    favorites,
    rated,
  };
  stats.persona = getPersona(stats);
  stats.insights = getInsights(data, carryOvers, stats);
  return stats;
}

function getPersona(s) {
  const avg = Number(s.avg) || 0;
  const dropRate = s.dropped / s.total;
  const doneRate = s.completed / s.total;

  if (s.total >= 100)
    return ["The Seasonal Demon", "100+ titles. Sleep is a side quest."];
  if (s.hours >= 500)
    return ["The Marathon Runner", `${s.hours} hours of pure commitment.`];
  if (dropRate >= 0.2)
    return [
      "The Ruthless Dropper",
      "Three episodes to impress you, or it's gone.",
    ];
  if (avg && avg < 6.5)
    return ["The Harsh Critic", "Your approval is a rare drop."];
  if (avg >= 8.3)
    return ["The Hype Machine", "You love almost everything you touch."];
  if (s.genreCount >= 25)
    return [
      "The Genre Explorer",
      `${s.genreCount} different genres and themes.`,
    ];
  if (doneRate >= 0.85)
    return ["The Completionist", "You finish what you start."];
  return ["The Balanced Otaku", "A bit of everything, in healthy doses."];
}

// Each insight is { key, icon, label, value, detail }. Ones without data are skipped.
function getInsights(data, carryOvers, stats) {
  const out = [];
  const add = (key, icon, label, value, detail) =>
    out.push({ key, icon, label, value, detail });

  // Binge speed
  const timed = data
    .map((a) => {
      const start = fullDate(a.list_status.start_date);
      const end = fullDate(a.list_status.finish_date);
      if (!start || !end || end < start) return null;
      const days = Math.round((end - start) / 86400000) + 1;
      const eps = a.list_status.num_episodes_watched || 0;
      return { a, days, eps, speed: eps / days };
    })
    .filter((x) => x && x.a.list_status.status === "completed");

  const binge = timed
    .filter((x) => x.eps >= 10)
    .sort((x, y) => y.speed - x.speed || y.eps - x.eps)[0];
  if (binge)
    add(
      "binge",
      "fa-bolt",
      "Fastest binge",
      title(binge.a),
      `${binge.eps} episodes in ${plural(binge.days, "day")}`,
    );

  const slow = [...timed].sort((x, y) => y.days - x.days)[0];
  if (slow && slow.days >= 30)
    add(
      "slow",
      "fa-hourglass-half",
      "Slowest burn",
      title(slow.a),
      `Took you ${slow.days} days`,
    );

  // You vs. the MAL community
  const gaps = stats.rated
    .filter((a) => a.node.mean)
    .map((a) => ({ a, gap: scoreOf(a) - a.node.mean }))
    .sort((x, y) => y.gap - x.gap);
  if (gaps.length) {
    const hot = gaps[0];
    const cold = gaps[gaps.length - 1];
    if (hot.gap >= 1)
      add(
        "hot",
        "fa-fire",
        "Your hottest take",
        title(hot.a),
        `You: ${scoreOf(hot.a)} · MAL: ${hot.a.node.mean}`,
      );
    if (cold.gap <= -1)
      add(
        "cold",
        "fa-snowflake",
        "Not impressed",
        title(cold.a),
        `You: ${scoreOf(cold.a)} · MAL: ${cold.a.node.mean}`,
      );

    const diff = average(gaps.map((g) => g.gap));
    add(
      "critic",
      "fa-gavel",
      "Critic meter",
      Math.abs(diff) < 0.25
        ? "In sync with MAL"
        : diff > 0
          ? "Generous judge"
          : "Tough judge",
      `${diff >= 0 ? "+" : ""}${diff.toFixed(2)} points vs. MAL average`,
    );
  }

  const gem = stats.rated
    .filter((a) => scoreOf(a) >= 8 && a.node.num_list_users)
    .sort((a, b) => a.node.num_list_users - b.node.num_list_users)[0];
  if (gem)
    add(
      "gem",
      "fa-gem",
      "Hidden gem",
      title(gem),
      `You gave it ${scoreOf(gem)} · on ${gem.node.num_list_users.toLocaleString()} lists`,
    );

  const peak = Math.max(...stats.finishedPerMonth);
  if (peak > 0)
    add(
      "month",
      "fa-calendar-check",
      "Busiest month",
      MONTHS[stats.finishedPerMonth.indexOf(peak)],
      `${plural(peak, "title")} finished`,
    );

  const oldest = data
    .filter((a) => a.node.start_season?.year)
    .sort((a, b) => a.node.start_season.year - b.node.start_season.year)[0];
  if (oldest)
    add(
      "oldest",
      "fa-clock-rotate-left",
      "Time traveller",
      title(oldest),
      `Your oldest pick, from ${oldest.node.start_season.year}`,
    );

  const byStart = data
    .filter((a) => fullDate(a.list_status.start_date))
    .sort((a, b) =>
      a.list_status.start_date.localeCompare(b.list_status.start_date),
    );
  if (byStart.length > 1) {
    const first = byStart[0];
    const last = byStart[byStart.length - 1];
    add(
      "first",
      "fa-flag",
      "First of the year",
      title(first),
      `Started ${first.list_status.start_date}`,
    );
    add(
      "last",
      "fa-flag-checkered",
      "Latest start",
      title(last),
      `Started ${last.list_status.start_date}`,
    );
  }

  add(
    "finish",
    "fa-circle-check",
    "Finish rate",
    `${Math.round((stats.completed / stats.total) * 100)}%`,
    `${stats.completed} completed · ${stats.dropped} dropped`,
  );

  if (stats.sources.length) {
    const [source, count] = stats.sources[0];
    const name = source
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    add(
      "source",
      "fa-book",
      "Favourite source",
      name,
      `${plural(count, "title")} adapted from it`,
    );
  }

  if (carryOvers.length)
    add(
      "carry",
      "fa-rotate-left",
      "Old business",
      plural(carryOvers.length, "title"),
      "Started earlier, finished this year",
    );

  return out;
}

/* ---------- dashboard ---------- */
function bars(values, labels) {
  const max = Math.max(...values, 1);
  return values
    .map(
      (v, i) => `<div class="bar-col" title="${labels[i]}: ${v}">
        <span class="bar-num">${v || ""}</span>
        <div class="bar-track"><div class="bar" style="height:${(v / max) * 100}%"></div></div>
        <span class="bar-lbl">${labels[i]}</span>
      </div>`,
    )
    .join("");
}

function updateUI() {
  const { username, year, stats } = STATE;
  $("dashboard").style.display = "grid";
  $("year-display").textContent = year;

  $("stat-total").textContent = stats.total;
  $("stat-episodes").textContent = stats.episodes.toLocaleString();
  $("stat-hours").textContent = stats.hours;
  $("stat-days").textContent = `${stats.days} full days`;
  $("stat-score").textContent = stats.avg;

  $("persona-name").textContent = stats.persona[0];
  $("persona-text").textContent = stats.persona[1];

  $("favTitle").textContent = stats.bestScore
    ? `Your ${stats.bestScore}/10s (${stats.favorites.length})`
    : "Your Favorites";
  $("topRatedGrid").innerHTML = stats.favorites.length
    ? stats.favorites
        .map(
          (
            a,
          ) => `<a class="anime-item" href="https://myanimelist.net/anime/${Number(a.node.id)}" target="_blank" rel="noopener">
            <img src="${esc(poster(a))}" alt="" loading="lazy">
            <div class="score-badge">${scoreOf(a)}</div>
            <div class="anime-name">${esc(title(a))}</div>
          </a>`,
        )
        .join("")
    : `<p class="muted">No rated anime yet</p>`;

  $("insights").innerHTML = stats.insights
    .map(
      (i) => `<div class="card insight">
        <h2><i class="fas ${i.icon}"></i> ${i.label}</h2>
        <div class="insight-value">${esc(i.value)}</div>
        <div class="muted">${esc(i.detail)}</div>
      </div>`,
    )
    .join("");

  $("monthChart").innerHTML = bars(
    stats.startedPerMonth,
    MONTHS.map((m) => m.slice(0, 3)),
  );
  $("scoreChart").innerHTML = bars(
    stats.scoreSpread,
    stats.scoreSpread.map((_, i) => String(i + 1)),
  );

  const list = (entries) =>
    entries
      .map(
        ([n, c]) =>
          `<li><span>${esc(n)}</span><span class="highlight">${c}</span></li>`,
      )
      .join("");
  $("genreList").innerHTML = list(stats.genres);
  $("studioList").innerHTML = list(stats.studios);

  drawRecap(username, year, stats);
}

/* ---------- modals ---------- */
function openModal(type) {
  if (!STATE) return;
  const { year, anime, carryOvers } = STATE;
  const body = $("modalBody");
  $("modalTitle").textContent =
    type === "list"
      ? `Full ${year} List (${anime.length})`
      : `${year} Finish Calendar`;
  $("mainModal").style.display = "flex";

  if (type === "list") {
    body.innerHTML = [...anime]
      .sort((a, b) =>
        b.list_status.start_date.localeCompare(a.list_status.start_date),
      )
      .map(
        (a) => `<div class="detail-card">
          <img src="${esc(poster(a))}" class="detail-img" alt="" loading="lazy">
          <div class="detail-info">
            <span class="detail-score">★ ${scoreOf(a) || "-"}</span>
            <div class="detail-title">${esc(title(a))}</div>
            <span class="muted">Start: ${esc(a.list_status.start_date)}</span><br>
            <span class="muted">Finish: ${esc(a.list_status.finish_date || "-")}</span>
          </div>
        </div>`,
      )
      .join("");
  } else {
    const all = [...anime, ...carryOvers];
    const months = MONTHS.map((name, i) => {
      const key = `${year}-${String(i + 1).padStart(2, "0")}`;
      const finished = all.filter((a) =>
        a.list_status.finish_date?.startsWith(key),
      );
      const rated = finished.filter((a) => scoreOf(a) > 0);
      const badge = rated.length
        ? `<span class="month-avg">★ ${average(rated.map(scoreOf)).toFixed(1)}</span>`
        : "";
      const items = finished
        .map((a) => {
          const old = carryOvers.includes(a);
          return `<div class="cal-item${old ? " carry" : ""}" title="${esc(title(a))}">
            <img src="${esc(poster(a))}" alt="${esc(title(a))}">
            <span class="cal-score">${old ? "↩ " : ""}${scoreOf(a) || "-"}</span>
          </div>`;
        })
        .join("");
      return `<div class="month-box">
        <div class="month-header"><span>${name}</span>${badge}</div>
        <div class="month-content">${items || '<div class="empty">No finishes</div>'}</div>
      </div>`;
    }).join("");
    const note = carryOvers.length
      ? `<p class="muted cal-note">↩ = started before ${year} (not counted in your stats)</p>`
      : "";
    body.innerHTML = `${note}<div class="calendar-grid">${months}</div>`;
  }
  body.scrollTop = 0;
}

function closeModal() {
  $("mainModal").style.display = "none";
}

/* ---------- recap infographic (drawn on <canvas>) ----------
   What you see is exactly what you download, and it scales to any screen. */
const W = 1080;
const H = 1920;
const PAD = 64;
const imageCache = new Map();
let drawId = 0;

function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (imageCache.has(url)) return imageCache.get(url);
  const attempt = (src) =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  // Try the CDN directly, then through the proxy if the CDN refuses CORS.
  const promise = attempt(url).then((img) => img || attempt(CORS_PROXY + url));
  imageCache.set(url, promise);
  return promise;
}

const font = (size, weight = 400) => `${weight} ${size}px Poppins, sans-serif`;

function fit(ctx, text, maxWidth) {
  text = String(text);
  if (ctx.measureText(text).width <= maxWidth) return text;
  while (text && ctx.measureText(`${text}…`).width > maxWidth)
    text = text.slice(0, -1);
  return `${text.trimEnd()}…`;
}

function write(
  ctx,
  text,
  x,
  y,
  { size = 28, weight = 400, color = "#fff", align = "left", max = W } = {},
) {
  ctx.font = font(size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(fit(ctx, text, max), x, y);
}

function box(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

// Same idea as CSS "object-fit: cover", so posters never stretch.
function cover(ctx, img, x, y, w, h, r = 0) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.clip();
  if (img) {
    const scale = Math.max(w / img.width, h / img.height);
    const sw = w / scale,
      sh = h / scale;
    ctx.drawImage(
      img,
      (img.width - sw) / 2,
      (img.height - sh) / 2,
      sw,
      sh,
      x,
      y,
      w,
      h,
    );
  } else {
    ctx.fillStyle = "#222836";
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

// Largest 2:3 poster that lets all `n` posters fit inside the area.
function posterGrid(n, areaW, areaH, gap) {
  const options = [];
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = Math.min(
      (areaW - gap * (cols - 1)) / cols,
      (areaH - gap * (rows - 1)) / rows / 1.5,
    );
    options.push({ cols, rows, w, h: w * 1.5 });
  }
  const widest = Math.max(...options.map((o) => o.w));
  // Among near-equal sizes, prefer fewer columns: it fills the height better.
  return options.find((o) => o.w >= widest * 0.95);
}

async function drawRecap(username, year, stats) {
  const id = ++drawId;
  $("downloadBtn").disabled = true;

  const MAX = 24;
  const shown = stats.favorites.slice(0, MAX);
  const [images] = await Promise.all([
    Promise.all(shown.map((a) => loadImage(poster(a, "large")))),
    Promise.all(
      [400, 600, 800].map((w) => document.fonts.load(font(20, w))),
    ).catch(() => {}),
  ]);
  if (id !== drawId) return; // a newer Generate replaced this one

  const canvas = $("recapCanvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const inner = W - PAD * 2;

  // Background: faded favourite poster under a dark gradient
  ctx.fillStyle = "#0f1218";
  ctx.fillRect(0, 0, W, H);
  if (images[0]) {
    ctx.globalAlpha = 0.22;
    cover(ctx, images[0], 0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, "rgba(15,18,24,0.55)");
  shade.addColorStop(1, "rgba(15,18,24,0.96)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  // Header
  const grad = ctx.createLinearGradient(W / 2 - 200, 0, W / 2 + 200, 0);
  grad.addColorStop(0, "#5865f2");
  grad.addColorStop(1, "#a855f7");
  write(ctx, year, W / 2, 165, {
    size: 150,
    weight: 800,
    color: grad,
    align: "center",
  });
  write(ctx, `${username.toUpperCase()}'S ANIME YEAR`, W / 2, 222, {
    size: 34,
    weight: 600,
    color: "#d5d8de",
    align: "center",
    max: inner,
  });
  write(ctx, stats.persona[0], W / 2, 278, {
    size: 34,
    weight: 800,
    color: "#f47521",
    align: "center",
    max: inner,
  });

  // Stat row
  box(ctx, PAD, 312, inner, 156, 24, "rgba(255,255,255,0.07)");
  [
    [stats.total, "TITLES"],
    [stats.episodes.toLocaleString(), "EPISODES"],
    [stats.hours.toLocaleString(), "HOURS"],
    [stats.avg, "AVG SCORE"],
  ].forEach(([value, label], i) => {
    const colW = inner / 4;
    const cx = PAD + colW * i + colW / 2;
    write(ctx, value, cx, 398, {
      size: 62,
      weight: 800,
      align: "center",
      max: colW - 16,
    });
    write(ctx, label, cx, 440, {
      size: 22,
      weight: 600,
      color: "#f47521",
      align: "center",
    });
  });

  const heading = (text, x, y) => {
    box(ctx, x, y - 27, 7, 32, 3, "#5865f2");
    write(ctx, text, x + 22, y, { size: 28, weight: 600, color: "#aab0bb" });
  };

  // Favourites
  const count = stats.favorites.length;
  heading(
    stats.bestScore
      ? `YOUR ${stats.bestScore}/10 CLUB (${count})`
      : "NO RATED ANIME YET",
    PAD,
    525,
  );
  const areaY = 550;
  const areaH = 570;
  if (shown.length) {
    const showTitles = shown.length <= 3;
    const gap = shown.length > 12 ? 10 : 18;
    const g = posterGrid(
      shown.length,
      inner,
      areaH - (showTitles ? 44 : 0),
      gap,
    );
    const totalH = g.rows * g.h + (g.rows - 1) * gap + (showTitles ? 44 : 0);
    const top = areaY + (areaH - totalH) / 2;
    shown.forEach((a, i) => {
      const row = Math.floor(i / g.cols);
      const inRow = Math.min(g.cols, shown.length - row * g.cols);
      const rowW = inRow * g.w + (inRow - 1) * gap;
      const x = (W - rowW) / 2 + (i % g.cols) * (g.w + gap);
      const y = top + row * (g.h + gap);
      cover(ctx, images[i], x, y, g.w, g.h, 12);
      if (showTitles)
        write(ctx, title(a), x + g.w / 2, y + g.h + 34, {
          size: 22,
          weight: 600,
          align: "center",
          max: g.w,
        });
    });
  }
  if (count > MAX)
    write(ctx, `+${count - MAX} more`, W - PAD, 525, {
      size: 26,
      weight: 600,
      color: "#f47521",
      align: "right",
    });

  // Highlights: the first four available, in this order
  const picks = [
    "binge",
    "hot",
    "month",
    "gem",
    "critic",
    "oldest",
    "finish",
    "source",
  ]
    .map((key) => stats.insights.find((i) => i.key === key))
    .filter(Boolean)
    .slice(0, 4);
  heading("HIGHLIGHTS", PAD, 1180);
  const cardW = (inner - 20) / 2;
  picks.forEach((p, i) => {
    const x = PAD + (i % 2) * (cardW + 20);
    const y = 1205 + Math.floor(i / 2) * 158;
    box(ctx, x, y, cardW, 140, 18, "rgba(255,255,255,0.07)");
    const text = { max: cardW - 44 };
    write(ctx, p.label.toUpperCase(), x + 22, y + 38, {
      ...text,
      size: 19,
      weight: 600,
      color: "#f47521",
    });
    write(ctx, p.value, x + 22, y + 82, { ...text, size: 30, weight: 800 });
    write(ctx, p.detail, x + 22, y + 118, {
      ...text,
      size: 20,
      color: "#aab0bb",
    });
  });

  // Genres & studios
  const colW = (inner - 48) / 2;
  [
    ["TOP GENRES", stats.genres, PAD],
    ["TOP STUDIOS", stats.studios, PAD + colW + 48],
  ].forEach(([label, entries, x]) => {
    heading(label, x, 1570);
    entries.forEach(([name, n], i) => {
      const y = 1625 + i * 50;
      write(ctx, name, x, y, { size: 28, weight: 600, max: colW - 70 });
      write(ctx, n, x + colW, y, {
        size: 28,
        weight: 600,
        color: "#7d88ff",
        align: "right",
      });
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ctx.fillRect(x, y + 15, colW, 1);
    });
  });

  write(ctx, "Made by Ayush", W / 2, H - 30, {
    size: 22,
    color: "#6b7280",
    align: "center",
  });
  $("downloadBtn").disabled = false;
}

function downloadRecap() {
  $("recapCanvas").toBlob((blob) => {
    if (!blob) return alert("Could not create the image");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Recap_${STATE.username}_${STATE.year}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");
}
