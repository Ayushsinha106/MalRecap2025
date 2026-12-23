const CLIENT_ID = import.meta.env.VITE_MAL_CLIENT_ID;
const CORS_PROXY = "https://cors-anywhere-mn0f.onrender.com/";
const DEFAULT_YEAR = 2026;
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MODES = {
  anime: { label: "Anime", creators: "Top Studios" },
  manga: { label: "Manga", creators: "Top Authors" },
  combined: { label: "Combined", creators: "Studios & Authors" },
};

// Set once per successful "Generate", so the dashboard, modals, recap and
// download always describe the same user and year.
let STATE = null;
let TAB = "anime";
const COMPARE = new Set(["anime", "manga"]);

const $ = (id) => document.getElementById(id);

/* ---------- small helpers ---------- */
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const num = (n) => n.toLocaleString();
const pretty = (v) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const progressText = (a) => plural(a.progress, a.type === "anime" ? "episode" : "chapter");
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
$("downloadBtn").addEventListener("click", () => downloadRecap($("recapCanvas"), TAB));
$("mainModal").addEventListener("click", (e) => {
  if (e.target === $("mainModal")) closeModal();
});
document.addEventListener("keydown", (e) => e.key === "Escape" && closeModal());
document.querySelectorAll(".tab").forEach((btn) =>
  btn.addEventListener("click", () => {
    TAB = btn.dataset.tab;
    render();
  }),
);
document.querySelectorAll("#compareChoices input").forEach((box) =>
  box.addEventListener("change", () => {
    if (box.checked) COMPARE.add(box.value);
    else if (COMPARE.size > 2) COMPARE.delete(box.value);
    else box.checked = true; // a comparison needs at least two
    renderCompare();
  }),
);
$("year-display").textContent = DEFAULT_YEAR;

async function startProcess() {
  const username = $("username").value.trim();
  const year = Number($("year").value) || DEFAULT_YEAR;
  if ($("generateBtn").disabled) return;
  if (!username) return alert("Enter username");
  if (year < 1960 || year > 2100) return alert("Enter a valid year");

  $("loading").style.display = "block";
  $("results").style.display = "none";
  $("generateBtn").disabled = true;

  try {
    // One list failing (e.g. private) should not hide the other.
    const results = await Promise.allSettled([
      fetchUserList(username, "anime"),
      fetchUserList(username, "manga"),
    ]);
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length === 2) throw failed[0].reason;

    const [anime, manga] = results.map((r) => (r.status === "fulfilled" ? r.value : []));
    const all = { anime, manga, combined: [...anime, ...manga] };
    const views = {};
    for (const mode in all) {
      // The recap is based on START date only.
      const items = all[mode].filter((a) => inYear(a.start, year));
      // Finished this year but started earlier: shown in the calendar, not in stats.
      const carryOvers = all[mode].filter(
        (a) => inYear(a.finish, year) && !inYear(a.start, year),
      );
      views[mode] = items.length
        ? { items, carryOvers, stats: processStats(items, carryOvers, year, mode) }
        : null;
    }
    if (!views.combined) throw new Error(`Nothing found starting in ${year}`);

    const warning = ["anime", "manga"]
      .filter((_, i) => results[i].status === "rejected")
      .map((m, i) => `Could not load your ${m} list: ${failed[i].reason.message}`)
      .join(" ");
    STATE = { username, year, views, warning };
    TAB = views.anime ? "anime" : "manga";
    render();
  } catch (err) {
    alert(err.message);
  } finally {
    $("loading").style.display = "none";
    $("generateBtn").disabled = false;
  }
}

// Turns an API entry into one shape shared by anime and manga.
function normalize({ node: n, list_status: s }, type) {
  const isAnime = type === "anime";
  const progress = (isAnime ? s.num_episodes_watched : s.num_chapters_read) || 0;
  let minutes;
  if (isAnime) {
    minutes = (progress * (n.average_episode_duration || 1440)) / 60;
  } else {
    // MAL has no reading time, so this is an estimate.
    const perChapter = /novel/.test(n.media_type) ? 20 : 5;
    minutes = progress ? progress * perChapter : (s.num_volumes_read || 0) * 45;
  }
  return {
    type,
    id: Number(n.id),
    title: n.title,
    pic: n.main_picture?.medium || "",
    picLarge: n.main_picture?.large || n.main_picture?.medium || "",
    score: s.score || 0,
    status: s.status,
    start: s.start_date || "",
    finish: s.finish_date || "",
    progress,
    minutes,
    mean: n.mean,
    users: n.num_list_users,
    format: n.media_type,
    source: n.source,
    released: n.start_season?.year || Number(n.start_date?.slice(0, 4)) || 0,
    genres: n.genres?.map((g) => g.name) || [],
    creators: isAnime
      ? n.studios?.map((st) => st.name) || []
      : n.authors
          ?.map((a) => `${a.node.first_name || ""} ${a.node.last_name || ""}`.trim())
          .filter(Boolean) || [],
  };
}

async function fetchUserList(username, type) {
  let list = [];
  const extra =
    type === "anime"
      ? "studios,average_episode_duration,start_season,source"
      : "authors{first_name,last_name},start_date";
  const fields = `list_status,genres,mean,num_list_users,media_type,${extra}`;
  let url = `${CORS_PROXY}https://api.myanimelist.net/v2/users/${encodeURIComponent(username)}/${type}list?fields=${fields}&limit=500&nsfw=true`;
  while (url) {
    const res = await fetch(url, { headers: { "X-MAL-CLIENT-ID": CLIENT_ID } });
    if (res.status === 404) throw new Error("User not found on MyAnimeList");
    if (res.status === 403) throw new Error("This list is private");
    if (!res.ok) throw new Error(`API Error (${res.status})`);
    const data = await res.json();
    list = list.concat(data.data.map((entry) => normalize(entry, type)));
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

function processStats(data, carryOvers, year, mode) {
  let episodes = 0,
    chapters = 0,
    animeMin = 0,
    mangaMin = 0;
  const genres = {},
    creators = {},
    studios = {},
    authors = {};
  const startedPerMonth = Array(12).fill(0);
  const finishedPerMonth = Array(12).fill(0);
  const count = (map, key) => (map[key] = (map[key] || 0) + 1);

  data.forEach((a) => {
    if (a.type === "anime") {
      episodes += a.progress;
      animeMin += a.minutes;
    } else {
      chapters += a.progress;
      mangaMin += a.minutes;
    }
    const month = Number(a.start.split("-")[1]);
    if (month) startedPerMonth[month - 1]++;
    a.genres.forEach((g) => count(genres, g));
    a.creators.forEach((c) => {
      count(creators, c);
      count(a.type === "anime" ? studios : authors, c);
    });
  });

  [...data, ...carryOvers].forEach((a) => {
    if (!inYear(a.finish, year)) return;
    const month = Number(a.finish.split("-")[1]);
    if (month) finishedPerMonth[month - 1]++;
  });

  const rated = data.filter((a) => a.score > 0);
  const bestScore = rated.reduce((m, a) => Math.max(m, a.score), 0);
  // Every title sharing the best score (all the 10s, or all the 9s if no 10s).
  const favorites = rated
    .filter((a) => a.score === bestScore)
    .sort((a, b) => (b.mean || 0) - (a.mean || 0));

  const scoreSpread = Array(10).fill(0);
  rated.forEach((a) => scoreSpread[a.score - 1]++);

  const minutes = animeMin + mangaMin;
  const stats = {
    mode,
    total: data.length,
    episodes,
    chapters,
    animeMin,
    mangaMin,
    hours: Math.round(minutes / 60),
    days: (minutes / 1440).toFixed(1),
    avg: rated.length ? average(rated.map((a) => a.score)).toFixed(2) : "–",
    completed: data.filter((a) => a.status === "completed").length,
    dropped: data.filter((a) => a.status === "dropped").length,
    genres: topEntries(genres),
    creators: topEntries(creators),
    studios: topEntries(studios),
    authors: topEntries(authors),
    genreCount: Object.keys(genres).length,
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
  const big = {
    anime: ["The Seasonal Demon", "100+ anime. Sleep is a side quest."],
    manga: ["The Library Dweller", "100+ manga. The shelf never ends."],
    combined: ["The Omnivore", "100+ titles across screen and page."],
  };

  if (s.total >= 100) return big[s.mode];
  if (s.hours >= 500) return ["The Marathon Runner", `${s.hours} hours of pure commitment.`];
  if (dropRate >= 0.2) return ["The Ruthless Dropper", "Impress you early, or it's gone."];
  if (avg && avg < 6.5) return ["The Harsh Critic", "Your approval is a rare drop."];
  if (avg >= 8.3) return ["The Hype Machine", "You love almost everything you touch."];
  if (s.genreCount >= 25) return ["The Genre Explorer", `${s.genreCount} different genres and themes.`];
  if (doneRate >= 0.85) return ["The Completionist", "You finish what you start."];
  return ["The Balanced Otaku", "A bit of everything, in healthy doses."];
}

// Each insight is { key, icon, label, value, detail }. Ones without data are skipped.
function getInsights(data, carryOvers, stats) {
  const out = [];
  const add = (key, icon, label, value, detail) =>
    out.push({ key, icon, label, value, detail });
  const tag = (a) =>
    stats.mode === "combined" ? `${a.title} (${a.type})` : a.title;

  if (stats.mode === "combined" && stats.animeMin + stats.mangaMin > 0) {
    const share = Math.round((stats.animeMin / (stats.animeMin + stats.mangaMin)) * 100);
    add("split", "fa-scale-balanced", "Screen vs page",
      share === 50 ? "Dead even" : share > 50 ? "Team Anime" : "Team Manga",
      `${share}% watching · ${100 - share}% reading (est.)`);

    const key = (a) => a.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const read = new Set(data.filter((a) => a.type === "manga").map(key));
    const both = data.filter((a) => a.type === "anime" && read.has(key(a)));
    if (both.length)
      add("both", "fa-clone", "Watched and read", plural(both.length, "story").replace("storys", "stories"),
        `Including ${both[0].title}`);
  }

  // Binge speed
  const timed = data
    .map((a) => {
      const start = fullDate(a.start);
      const end = fullDate(a.finish);
      if (!start || !end || end < start || a.status !== "completed") return null;
      const days = Math.round((end - start) / 86400000) + 1;
      return { a, days, speed: a.minutes / days };
    })
    .filter(Boolean);

  const binge = timed
    .filter((x) => x.a.progress >= 10)
    .sort((x, y) => y.speed - x.speed)[0];
  if (binge)
    add("binge", "fa-bolt", "Fastest binge", tag(binge.a),
      `${progressText(binge.a)} in ${plural(binge.days, "day")}`);

  const slow = [...timed].sort((x, y) => y.days - x.days)[0];
  if (slow && slow.days >= 30)
    add("slow", "fa-hourglass-half", "Slowest burn", tag(slow.a), `Took you ${slow.days} days`);

  // You vs. the MAL community
  const gaps = stats.rated
    .filter((a) => a.mean)
    .map((a) => ({ a, gap: a.score - a.mean }))
    .sort((x, y) => y.gap - x.gap);
  if (gaps.length) {
    const hot = gaps[0];
    const cold = gaps[gaps.length - 1];
    if (hot.gap >= 1)
      add("hot", "fa-fire", "Your hottest take", tag(hot.a), `You: ${hot.a.score} · MAL: ${hot.a.mean}`);
    if (cold.gap <= -1)
      add("cold", "fa-snowflake", "Not impressed", tag(cold.a), `You: ${cold.a.score} · MAL: ${cold.a.mean}`);

    const diff = average(gaps.map((g) => g.gap));
    add("critic", "fa-gavel", "Critic meter",
      Math.abs(diff) < 0.25 ? "In sync with MAL" : diff > 0 ? "Generous judge" : "Tough judge",
      `${diff >= 0 ? "+" : ""}${diff.toFixed(2)} points vs. MAL average`);
  }

  const gem = stats.rated
    .filter((a) => a.score >= 8 && a.users)
    .sort((a, b) => a.users - b.users)[0];
  if (gem)
    add("gem", "fa-gem", "Hidden gem", tag(gem), `You gave it ${gem.score} · on ${num(gem.users)} lists`);

  const peak = Math.max(...stats.finishedPerMonth);
  if (peak > 0)
    add("month", "fa-calendar-check", "Busiest month",
      MONTHS[stats.finishedPerMonth.indexOf(peak)], `${plural(peak, "title")} finished`);

  const oldest = data.filter((a) => a.released).sort((a, b) => a.released - b.released)[0];
  if (oldest)
    add("oldest", "fa-clock-rotate-left", "Time traveller", tag(oldest),
      `Your oldest pick, from ${oldest.released}`);

  const byStart = data
    .filter((a) => fullDate(a.start))
    .sort((a, b) => a.start.localeCompare(b.start));
  if (byStart.length > 1) {
    const first = byStart[0];
    const last = byStart[byStart.length - 1];
    add("first", "fa-flag", "First of the year", tag(first), `Started ${first.start}`);
    add("last", "fa-flag-checkered", "Latest start", tag(last), `Started ${last.start}`);
  }

  add("finish", "fa-circle-check", "Finish rate",
    `${Math.round((stats.completed / stats.total) * 100)}%`,
    `${stats.completed} completed · ${stats.dropped} dropped`);

  // Anime: what it was adapted from. Manga: manga / manhwa / light novel...
  const field = stats.mode === "anime" ? "source" : stats.mode === "manga" ? "format" : null;
  if (field) {
    const counts = {};
    data.forEach((a) => a[field] && (counts[a[field]] = (counts[a[field]] || 0) + 1));
    const [top] = topEntries(counts, 1);
    if (top)
      add("source", "fa-book", field === "source" ? "Favourite source" : "Favourite format",
        pretty(top[0]), plural(top[1], "title"));
  }

  if (carryOvers.length)
    add("carry", "fa-rotate-left", "Old business", plural(carryOvers.length, "title"),
      "Started earlier, finished this year");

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

const hoursLabel = (mode) => (mode === "anime" ? "Hours" : "Est. hours");
const malLink = (a) => `https://myanimelist.net/${a.type}/${a.id}`;

function posterTiles(items, mode) {
  return items
    .map(
      (a) => `<a class="anime-item" href="${malLink(a)}" target="_blank" rel="noopener" title="${esc(a.title)}">
        <img src="${esc(a.pic)}" alt="${esc(a.title)}" loading="lazy">
        <div class="score-badge">${a.score}</div>
        ${mode === "combined" ? `<div class="type-badge">${a.type}</div>` : ""}
        <div class="anime-name">${esc(a.title)}</div>
      </a>`,
    )
    .join("");
}

function render() {
  const { year, views, warning } = STATE;
  $("results").style.display = "block";
  $("year-display").textContent = year;
  $("warning").textContent = warning;
  document.querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === TAB);
    b.setAttribute("aria-pressed", b.dataset.tab === TAB);
  });

  const view = views[TAB];
  $("compare").style.display = TAB === "compare" ? "block" : "none";
  $("dashboard").style.display = TAB !== "compare" && view ? "grid" : "none";
  $("emptyTab").style.display = TAB !== "compare" && !view ? "block" : "none";
  $("app-name").textContent = TAB === "manga" ? "Manga" : TAB === "anime" ? "Anime" : "Otaku";

  if (TAB === "compare") return renderCompare();
  if (!view) {
    $("emptyTab").textContent = `No ${TAB} started in ${year}.`;
    return;
  }
  updateUI(view.stats);
}

function updateUI(stats) {
  const { mode } = stats;
  $("stat-total").textContent = stats.total;
  $("unit-label").textContent =
    mode === "anime" ? "Episodes" : mode === "manga" ? "Chapters" : "Eps / Chapters";
  $("stat-units").textContent =
    mode === "anime" ? num(stats.episodes)
    : mode === "manga" ? num(stats.chapters)
    : `${num(stats.episodes)} / ${num(stats.chapters)}`;
  $("stat-units").classList.toggle("long", mode === "combined");
  $("hours-label").textContent = hoursLabel(mode);
  $("stat-hours").textContent = num(stats.hours);
  $("stat-days").textContent = `${stats.days} full days`;
  $("stat-score").textContent = stats.avg;
  $("persona-name").textContent = stats.persona[0];
  $("persona-text").textContent = stats.persona[1];

  $("favTitle").textContent = stats.bestScore
    ? `Your ${stats.bestScore}/10s (${stats.favorites.length})`
    : "Your Favorites";
  $("topRatedGrid").innerHTML = stats.favorites.length
    ? posterTiles(stats.favorites, mode)
    : `<p class="muted">Nothing rated yet</p>`;

  $("insights").innerHTML = stats.insights
    .map(
      (i) => `<div class="card insight">
        <h2><i class="fas ${i.icon}"></i> ${i.label}</h2>
        <div class="insight-value">${esc(i.value)}</div>
        <div class="muted">${esc(i.detail)}</div>
      </div>`,
    )
    .join("");

  $("monthChart").innerHTML = bars(stats.startedPerMonth, MONTHS.map((m) => m.slice(0, 3)));
  $("scoreChart").innerHTML = bars(stats.scoreSpread, stats.scoreSpread.map((_, i) => String(i + 1)));

  const list = (entries) =>
    entries
      .map(([n, c]) => `<li><span>${esc(n)}</span><span class="highlight">${c}</span></li>`)
      .join("") || `<li class="muted">No data</li>`;
  $("genreList").innerHTML = list(stats.genres);
  $("creatorTitle").textContent = mode === "manga" ? "Top Authors" : "Top Studios";
  $("studioList").innerHTML = list(mode === "manga" ? stats.authors : stats.studios);
  $("authorCard").style.display = mode === "combined" ? "flex" : "none";
  $("authorList").innerHTML = list(stats.authors);

  drawRecap($("recapCanvas"), $("downloadBtn"), STATE.username, STATE.year, stats);
}

/* ---------- side-by-side comparison ---------- */
function renderCompare() {
  const { views, username, year } = STATE;
  const modes = Object.keys(MODES).filter((m) => COMPARE.has(m));
  const stats = modes.map((m) => views[m]?.stats);
  const insight = (s, key) => s.insights.find((i) => i.key === key)?.value;

  // [label, getter, highlight the higher of anime / manga]
  const rows = [
    ["Personality", (s) => s.persona[0]],
    ["Titles started", (s) => s.total, true],
    ["Episodes", (s) => (s.mode === "manga" ? "–" : num(s.episodes))],
    ["Chapters", (s) => (s.mode === "anime" ? "–" : num(s.chapters))],
    ["Hours (reading is estimated)", (s) => s.hours, true],
    ["Average score", (s) => s.avg, true],
    ["Completed", (s) => s.completed, true],
    ["Dropped", (s) => s.dropped],
    ["Finish rate", (s) => `${Math.round((s.completed / s.total) * 100)}%`, true],
    ["Top-score titles", (s) => (s.bestScore ? `${s.favorites.length} × ${s.bestScore}/10` : "–")],
    ["Top genre", (s) => s.genres[0]?.[0]],
    ["Top studio / author", (s) => s.creators[0]?.[0]],
    ["Fastest binge", (s) => insight(s, "binge")],
    ["Hottest take", (s) => insight(s, "hot")],
    ["Hidden gem", (s) => insight(s, "gem")],
    ["Busiest month", (s) => insight(s, "month")],
  ];

  const cells = (get, highlight) => {
    const values = stats.map((s) => (s ? (get(s) ?? "–") : "–"));
    const rivals = values
      .filter((_, i) => modes[i] !== "combined" && stats[i])
      .map((v) => parseFloat(v));
    const best = Math.max(...rivals);
    const clear = rivals.length === 2 && rivals[0] !== rivals[1];
    return values
      .map((v, i) => {
        const win = highlight && clear && modes[i] !== "combined" && parseFloat(v) === best;
        return `<div class="cmp-cell${win ? " win" : ""}">${esc(v)}</div>`;
      })
      .join("");
  };

  const table = $("compareTable");
  table.style.setProperty("--cols", modes.length);
  table.innerHTML =
    modes.map((m) => `<div class="cmp-head">${MODES[m].label}</div>`).join("") +
    rows.map(([label, get, hi]) => `<div class="cmp-label">${label}</div>${cells(get, hi)}`).join("") +
    `<div class="cmp-label">Favorites</div>` +
    stats
      .map((s, i) =>
        s?.favorites.length
          ? `<div class="cmp-cell"><div class="cmp-posters">${posterTiles(s.favorites.slice(0, 6), modes[i])}</div></div>`
          : `<div class="cmp-cell">–</div>`,
      )
      .join("");

  const recaps = $("compareRecaps");
  recaps.style.setProperty("--cols", modes.length);
  recaps.innerHTML = "";
  modes.forEach((m, i) => {
    const col = document.createElement("div");
    col.className = "cmp-recap";
    if (stats[i]) {
      const canvas = document.createElement("canvas");
      const button = document.createElement("button");
      button.className = "btn download";
      button.textContent = `Download ${MODES[m].label}`;
      button.addEventListener("click", () => downloadRecap(canvas, m));
      col.append(canvas, button);
      drawRecap(canvas, button, username, year, stats[i]);
    } else {
      col.innerHTML = `<p class="muted">No ${m} started in ${year}</p>`;
    }
    recaps.append(col);
  });
}

/* ---------- modals ---------- */
function openModal(type) {
  const view = STATE?.views[TAB];
  if (!view) return;
  const { year } = STATE;
  const { items, carryOvers } = view;
  const body = $("modalBody");
  const label = TAB === "combined" ? "" : `${MODES[TAB].label} `;
  $("modalTitle").textContent =
    type === "list" ? `Full ${year} ${label}List (${items.length})` : `${year} ${label}Finish Calendar`;
  $("mainModal").style.display = "flex";

  if (type === "list") {
    body.innerHTML = [...items]
      .sort((a, b) => b.start.localeCompare(a.start))
      .map(
        (a) => `<div class="detail-card">
          <img src="${esc(a.pic)}" class="detail-img" alt="" loading="lazy">
          <div class="detail-info">
            <span class="detail-score">★ ${a.score || "-"}</span>
            <div class="detail-title">${esc(a.title)}</div>
            <span class="muted">${pretty(a.type)} · ${progressText(a)}</span><br>
            <span class="muted">Start: ${esc(a.start)}</span><br>
            <span class="muted">Finish: ${esc(a.finish || "-")}</span>
          </div>
        </div>`,
      )
      .join("");
  } else {
    const all = [...items, ...carryOvers];
    const months = MONTHS.map((name, i) => {
      const key = `${year}-${String(i + 1).padStart(2, "0")}`;
      const finished = all.filter((a) => a.finish.startsWith(key));
      const rated = finished.filter((a) => a.score > 0);
      const badge = rated.length
        ? `<span class="month-avg">★ ${average(rated.map((a) => a.score)).toFixed(1)}</span>`
        : "";
      const tiles = finished
        .map((a) => {
          const old = carryOvers.includes(a);
          const mark = TAB === "combined" && a.type === "manga" ? `<span class="type-badge">M</span>` : "";
          return `<div class="cal-item${old ? " carry" : ""}" title="${esc(a.title)}">
            <img src="${esc(a.pic)}" alt="${esc(a.title)}">${mark}
            <span class="cal-score">${old ? "↩ " : ""}${a.score || "-"}</span>
          </div>`;
        })
        .join("");
      return `<div class="month-box">
        <div class="month-header"><span>${name}</span>${badge}</div>
        <div class="month-content">${tiles || '<div class="empty">No finishes</div>'}</div>
      </div>`;
    }).join("");
    const notes = [
      carryOvers.length ? `↩ = started before ${year} (not counted in your stats)` : "",
      TAB === "combined" ? "M = manga" : "",
    ].filter(Boolean);
    body.innerHTML = `<p class="muted cal-note">${notes.join(" · ")}</p><div class="calendar-grid">${months}</div>`;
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
const drawIds = new WeakMap(); // newest draw per canvas wins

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
  while (text && ctx.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1);
  return `${text.trimEnd()}…`;
}

function write(ctx, text, x, y, { size = 28, weight = 400, color = "#fff", align = "left", max = W } = {}) {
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
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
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
    const w = Math.min((areaW - gap * (cols - 1)) / cols, (areaH - gap * (rows - 1)) / rows / 1.5);
    options.push({ cols, rows, w, h: w * 1.5 });
  }
  const widest = Math.max(...options.map((o) => o.w));
  // Among near-equal sizes, prefer fewer columns: it fills the height better.
  return options.find((o) => o.w >= widest * 0.95);
}

async function drawRecap(canvas, button, username, year, stats) {
  const { mode } = stats;
  const id = (drawIds.get(canvas) || 0) + 1;
  drawIds.set(canvas, id);
  button.disabled = true;

  const MAX = 24;
  const shown = stats.favorites.slice(0, MAX);
  const [images] = await Promise.all([
    Promise.all(shown.map((a) => loadImage(a.picLarge))),
    Promise.all([400, 600, 800].map((w) => document.fonts.load(font(20, w)))).catch(() => {}),
  ]);
  if (drawIds.get(canvas) !== id) return; // a newer draw replaced this one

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
  write(ctx, year, W / 2, 165, { size: 150, weight: 800, color: grad, align: "center" });
  write(ctx, `${username.toUpperCase()}'S ${mode === "combined" ? "ANIME + MANGA" : mode.toUpperCase()} YEAR`, W / 2, 222, { size: 34, weight: 600, color: "#d5d8de", align: "center", max: inner });
  write(ctx, stats.persona[0], W / 2, 278, { size: 34, weight: 800, color: "#f47521", align: "center", max: inner });

  // Stat row
  box(ctx, PAD, 312, inner, 156, 24, "rgba(255,255,255,0.07)");
  const figures = [
    [stats.total, "TITLES"],
    mode !== "manga" && [num(stats.episodes), "EPISODES"],
    mode !== "anime" && [num(stats.chapters), "CHAPTERS"],
    [num(stats.hours), hoursLabel(mode).toUpperCase()],
    [stats.avg, "AVG SCORE"],
  ].filter(Boolean);
  figures.forEach(([value, label], i) => {
    const colW = inner / figures.length;
    const cx = PAD + colW * i + colW / 2;
    const size = figures.length > 4 ? 50 : 62;
    write(ctx, value, cx, 398, { size, weight: 800, align: "center", max: colW - 12 });
    write(ctx, label, cx, 440, { size: 21, weight: 600, color: "#f47521", align: "center" });
  });

  const heading = (text, x, y) => {
    box(ctx, x, y - 27, 7, 32, 3, "#5865f2");
    write(ctx, text, x + 22, y, { size: 28, weight: 600, color: "#aab0bb" });
  };

  // Favourites
  const count = stats.favorites.length;
  heading(
    stats.bestScore ? `YOUR ${stats.bestScore}/10 CLUB (${count})` : "NO RATED ANIME YET",
    PAD, 525,
  );
  const areaY = 550;
  const areaH = 570;
  if (shown.length) {
    const showTitles = shown.length <= 3;
    const gap = shown.length > 12 ? 10 : 18;
    const g = posterGrid(shown.length, inner, areaH - (showTitles ? 44 : 0), gap);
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
        write(ctx, a.title, x + g.w / 2, y + g.h + 34, { size: 22, weight: 600, align: "center", max: g.w });
    });
  }
  if (count > MAX)
    write(ctx, `+${count - MAX} more`, W - PAD, 525, { size: 26, weight: 600, color: "#f47521", align: "right" });

  // Highlights: the first four available, in this order
  const picks = ["split", "binge", "hot", "month", "gem", "critic", "oldest", "finish", "source"]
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
    write(ctx, p.label.toUpperCase(), x + 22, y + 38, { ...text, size: 19, weight: 600, color: "#f47521" });
    write(ctx, p.value, x + 22, y + 82, { ...text, size: 30, weight: 800 });
    write(ctx, p.detail, x + 22, y + 118, { ...text, size: 20, color: "#aab0bb" });
  });

  // Genres & studios
  const colW = (inner - 48) / 2;
  [
    ["TOP GENRES", stats.genres, PAD],
    [MODES[mode].creators.toUpperCase(), stats.creators, PAD + colW + 48],
  ].forEach(([label, entries, x]) => {
    heading(label, x, 1570);
    entries.forEach(([name, n], i) => {
      const y = 1625 + i * 50;
      write(ctx, name, x, y, { size: 28, weight: 600, max: colW - 70 });
      write(ctx, n, x + colW, y, { size: 28, weight: 600, color: "#7d88ff", align: "right" });
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ctx.fillRect(x, y + 15, colW, 1);
    });
  });

  write(ctx, "Made by Ayush", W / 2, H - 30, { size: 22, color: "#6b7280", align: "center" });
  button.disabled = false;
}

function downloadRecap(canvas, mode) {
  canvas.toBlob((blob) => {
    if (!blob) return alert("Could not create the image");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Recap_${STATE.username}_${mode}_${STATE.year}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");
}