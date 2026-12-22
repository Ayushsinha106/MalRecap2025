const CLIENT_ID = import.meta.env.VITE_MAL_CLIENT_ID;
const CORS_PROXY = "https://cors-anywhere-mn0f.onrender.com/";
const TARGET_YEAR = document.getElementById("year").value || 2026;
let GLOBAL_DATA = [];

document.getElementById("year-display").innerText = TARGET_YEAR;
document.getElementById("generateBtn").addEventListener("click", startProcess);

const rYear = document.getElementById("r-year");
rYear.textContent = TARGET_YEAR.value || 2026;

async function startProcess() {
  const username = document.getElementById("username").value.trim();
  const TARGET_YEAR = document.getElementById("year").value || 2026;
  if (!username) return alert("Enter username");

  document.getElementById("loading").style.display = "block";
  document.getElementById("dashboard").style.display = "none";

  try {
    const allAnime = await fetchUserList(username);

    // --- CHANGED FILTER LOGIC: Start Date ONLY ---
    const yearAnime = allAnime.filter((anime) => {
      const start = anime.list_status.start_date || "";
      // Only check if it started in 2025
      return start.includes(TARGET_YEAR.toString());
    });

    if (yearAnime.length === 0)
      throw new Error(`No anime found starting in ${TARGET_YEAR}`);

    GLOBAL_DATA = yearAnime;
    const stats = processStats(yearAnime);
    updateUI(stats, username);
  } catch (err) {
    alert(err.message);
  } finally {
    document.getElementById("loading").style.display = "none";
  }
}

async function fetchUserList(username) {
  let list = [];
  let url = `${CORS_PROXY}https://api.myanimelist.net/v2/users/${username}/animelist?fields=list_status,genres,studios,mean,num_episodes,average_episode_duration,media_type,main_picture&limit=500&nsfw=true`;
  while (url) {
    const res = await fetch(url, {
      headers: { "X-MAL-CLIENT-ID": CLIENT_ID },
    });
    if (!res.ok) throw new Error("API Error");
    const data = await res.json();
    list = [...list, ...data.data];
    url = data.paging?.next ? CORS_PROXY + data.paging.next : null;
  }
  return list;
}

function processStats(data) {
  let eps = 0,
    sec = 0,
    scoreSum = 0,
    scoreCount = 0;
  let genres = {},
    studios = {},
    monthly = Array(12).fill(0);
  const topRated = [...data]
    .filter((a) => a.list_status.score > 0)
    .sort((a, b) => b.list_status.score - a.list_status.score);

  data.forEach((item) => {
    const n = item.node,
      s = item.list_status;
    const dur = n.average_episode_duration || 1440;
    eps += s.num_episodes_watched;
    sec += s.num_episodes_watched * dur;
    if (s.score > 0) {
      scoreSum += s.score;
      scoreCount++;
    }

    // Calendar logic: Still based on finish date for the calendar view
    // But dataset is based on Start Date.
    if (s.finish_date && s.finish_date.includes(TARGET_YEAR)) {
      monthly[parseInt(s.finish_date.split("-")[1]) - 1]++;
    }

    n.genres?.forEach((g) => (genres[g.name] = (genres[g.name] || 0) + 1));
    n.studios?.forEach(
      (st) => (studios[st.name] = (studios[st.name] || 0) + 1),
    );
  });

  return {
    total: data.length,
    hours: Math.round(sec / 3600),
    avg: scoreCount ? (scoreSum / scoreCount).toFixed(2) : 0,
    genres: Object.entries(genres)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5),
    studios: Object.entries(studios)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5),
    monthly,
    topRated: topRated.slice(0, 6),
    top3: topRated.slice(0, 3), // For Recap
    favImg: topRated[0]?.node.main_picture?.large,
  };
}

function updateUI(stats, username) {
  document.getElementById("dashboard").style.display = "grid";

  // Dashboard Stats
  document.getElementById("stat-total").innerText = stats.total;
  document.getElementById("stat-hours").innerText = stats.hours;
  document.getElementById("stat-score").innerText = stats.avg;

  // Top Rated Grid (Web)
  const grid = document.getElementById("topRatedGrid");
  grid.innerHTML = "";
  stats.topRated.forEach((a) => {
    grid.innerHTML += `<div class="anime-item"><img src="${a.node.main_picture?.medium}" crossorigin="anonymous"><div class="score-badge">${a.list_status.score}</div></div>`;
  });

  // Genre List (Web)
  document.getElementById("genreList").innerHTML = stats.genres
    .map(
      ([n, c]) =>
        `<li><span>${n}</span><span class="highlight">${c}</span></li>`,
    )
    .join("");

  // --- RECAP INFOGRAPHIC POPULATION ---
  document.getElementById("r-username").innerText = username + "'s ANIME YEAR";
  document.getElementById("r-total").innerText = stats.total;
  document.getElementById("r-hours").innerText = stats.hours;
  document.getElementById("r-score").innerText = stats.avg;

  // Recap Background
  if (stats.favImg)
    document.getElementById("recap-bg").style.backgroundImage =
      `url('${stats.favImg}')`;

  // Recap Top 3 Images
  const rTop3 = document.getElementById("r-top3-container");
  rTop3.innerHTML = "";
  if (stats.top3.length > 0) {
    stats.top3.forEach((a) => {
      const img = a.node.main_picture ? a.node.main_picture.large : "";
      rTop3.innerHTML += `
                        <div class="r-anime-card">
                            <img src="${img}" class="r-anime-img" crossorigin="anonymous">
                            <div class="r-anime-title">${a.node.title}</div>
                            <div class="r-anime-score">★ ${a.list_status.score}</div>
                        </div>
                    `;
    });
  } else {
    rTop3.innerHTML =
      "<p style='text-align:center; width:100%;'>No rated anime yet</p>";
  }

  // Recap Genres & Studios
  const fillRecapList = (id, list) => {
    const el = document.getElementById(id);
    el.innerHTML = list
      .map(
        ([n, c]) => `
                    <div class="r-list-item">
                        <span class="r-list-name">${n}</span>
                        <span class="r-list-val">${c}</span>
                    </div>`,
      )
      .join("");
  };
  fillRecapList("r-genres-col", stats.genres);
  fillRecapList("r-studios-col", stats.studios);
}

// --- MODAL & DOWNLOAD ---
window.openModal = function (type) {
  const body = document.getElementById("modalBody");
  document.getElementById("modalTitle").innerText =
    type === "list" ? "Full 2025 List" : "Calendar View";
  body.innerHTML = "";
  document.getElementById("mainModal").style.display = "flex";

  if (type === "list") {
    GLOBAL_DATA.sort((a, b) =>
      (b.list_status.start_date || "").localeCompare(
        a.list_status.start_date || "",
      ),
    ).forEach((item) => {
      const n = item.node;
      body.innerHTML += `
                        <div class="detail-card">
                            <img src="${
                              n.main_picture?.medium
                            }" class="detail-img">
                            <div class="detail-info">
                                <span style="float:right;color:var(--accent);">★ ${
                                  item.list_status.score || "-"
                                }</span>
                                <div class="detail-title">${n.title}</div>
                                <span class="tag">Start: ${
                                  item.list_status.start_date
                                }</span>
                            </div>
                        </div>`;
    });
  } else {
    // Calendar View Logic
    const grid = document.createElement("div");
    grid.className = "calendar-grid";
    const months = [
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

    months.forEach((mName, idx) => {
      const mBox = document.createElement("div");
      mBox.className = "month-box";
      const mNum = (idx + 1).toString().padStart(2, "0");
      // Filter specifically for Finish Date in this month for calendar visualization
      const mAnime = GLOBAL_DATA.filter(
        (a) =>
          a.list_status.finish_date &&
          a.list_status.finish_date.includes(`${TARGET_YEAR}-${mNum}`),
      );

      // Avg Calc
      let avgDisplay = "";
      const rated = mAnime.filter((a) => a.list_status.score > 0);
      if (rated.length > 0)
        avgDisplay = `<span style="background:rgba(244,117,33,0.2);color:var(--accent);padding:2px 6px;border-radius:4px;font-size:0.8rem;">★ ${(
          rated.reduce((s, a) => s + a.list_status.score, 0) / rated.length
        ).toFixed(1)}</span>`;

      mBox.innerHTML = `<div class="month-header"><span>${mName}</span> ${avgDisplay}</div>`;
      const content = document.createElement("div");
      content.className = "month-content";

      if (mAnime.length === 0)
        content.innerHTML = `<div style="width:100%;text-align:center;color:#444;font-style:italic;padding:20px;">No finishes</div>`;
      else
        mAnime.forEach(
          (a) =>
            (content.innerHTML += `<div class="cal-item"><img src="${
              a.node.main_picture?.medium
            }"><div style="position:absolute;bottom:0;right:0;background:var(--accent);color:#000;font-size:0.6rem;padding:1px 3px;">${
              a.list_status.score || "-"
            }</div></div>`),
        );

      mBox.appendChild(content);
      grid.appendChild(mBox);
    });
    body.appendChild(grid);
  }
};

window.closeModal = function () {
  document.getElementById("mainModal").style.display = "none";
};

window.downloadRecap = function () {
  // Force scroll to top to prevent rendering issues
  window.scrollTo(0, 0);
  const el = document.getElementById("recap-wrapper");

  html2canvas(el, {
    useCORS: true,
    backgroundColor: "#0f1218",
    scale: 2, // High res
  }).then((c) => {
    const a = document.createElement("a");
    a.download = `Recap_${TARGET_YEAR}.png`;
    a.href = c.toDataURL();
    a.click();
  });
};
