const CACHE_KEY = "new_species_carousel_v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // Refresh automatically every 6 hours

let currentMode = "explorer";
let currentIndex = 0;
let speciesList = [];

// Friendly mapping from taxonomic Class/Phylum to icons and kid-friendly descriptions
const GROUP_GUIDE = {
  Insecta: { emoji: "🪲", label: "Insect", kidDesc: "a six-legged insect—part of the largest and most diverse group of animals on Earth!" },
  Arachnida: { emoji: "🕷️", label: "Arachnid", kidDesc: "an eight-legged arachnid, related to spiders, scorpions, and mites." },
  Amphibia: { emoji: "🐸", label: "Amphibian", kidDesc: "an amphibian that usually starts life in water and breathes partly through its skin." },
  Reptilia: { emoji: "🦎", label: "Reptile", kidDesc: "a cold-blooded reptile covered in protective scales." },
  Aves: { emoji: "🐦", label: "Bird", kidDesc: "a feathered, warm-blooded bird newly recognized by ornithologists." },
  Mammalia: { emoji: "🦊", label: "Mammal", kidDesc: "a warm-blooded mammal—one of the rarest kinds of new animal discoveries!" },
  Actinopterygii: { emoji: "🐟", label: "Ray-Finned Fish", kidDesc: "a fish with bony fin rays, discovered in rivers, reefs, or the deep ocean." },
  Elasmobranchii: { emoji: "🦈", label: "Shark or Ray", kidDesc: "a cartilaginous fish related to sharks, skates, and rays." },
  Malacostraca: { emoji: "🦀", label: "Crustacean", kidDesc: "an armored crustacean, cousin to crabs, shrimp, and lobsters." },
  Gastropoda: { emoji: "🐌", label: "Snail or Slug", kidDesc: "a soft-bodied mollusk that glides on a muscular foot." },
  Bivalvia: { emoji: "🐚", label: "Bivalve Mollusk", kidDesc: "a hinged two-shell mollusk related to clams and mussels." },
  Anthozoa: { emoji: "🪸", label: "Coral or Anemone", kidDesc: "a marine cnidarian that builds reefs or anchors to the seafloor." },
  Polychaeta: { emoji: "🪱", label: "Marine Worm", kidDesc: "a segmented ocean worm often found around reefs or deep-sea vents." }
};

// Fallback dataset if offline or rate-limited
const FALLBACK_SPECIES = [
  {
    key: 2435099,
    canonicalName: "Aenigmachanna gollum",
    authorship: "Britz, Anoop, Dahanukar & Raghavan, 2019",
    phylum: "Chordata",
    class: "Actinopterygii",
    order: "Anabantiformes",
    family: "Aenigmachannidae",
    genus: "Aenigmachanna",
    publishedIn: "Zootaxa 4603(2): 377-388",
    imageUrl: null
  },
  {
    key: 10945210,
    canonicalName: "Boophis marojezensis",
    authorship: "Glaw & Vences, 2024",
    phylum: "Chordata",
    class: "Amphibia",
    order: "Anura",
    family: "Mantellidae",
    genus: "Boophis",
    publishedIn: "Vertebrate Zoology",
    imageUrl: null
  }
];

function getGroupInfo(sp) {
  const cls = sp.class || "";
  if (GROUP_GUIDE[cls]) return GROUP_GUIDE[cls];
  if (sp.phylum === "Mollusca") return { emoji: "🐚", label: "Mollusk", kidDesc: "a soft-bodied invertebrate from the mollusk family." };
  if (sp.phylum === "Arthropoda") return { emoji: "🦗", label: "Arthropod", kidDesc: "a jointed-leg invertebrate with an outer exoskeleton." };
  if (sp.phylum === "Chordata") return { emoji: "🐾", label: "Vertebrate", kidDesc: "an animal with a backbone newly documented by field biologists." };
  return { emoji: "🔬", label: sp.phylum || "Animal", kidDesc: "a newly cataloged member of the animal kingdom." };
}

function decodeSpeciesName(sp) {
  const parts = (sp.canonicalName || "").split(" ");
  const genus = parts[0] || "Unknown";
  const epithet = parts[1] || "sp.";
  return `The first word, "${genus}", is its Genus (its closest cousin group). The second word, "${epithet}", is its unique species name chosen by the scientists who discovered it (${sp.authorship || "recent study"}).`;
}

async function resolveSpeciesImage(sp) {
  // 1. Check Wikipedia REST summary for an existing photo
  try {
    const wikiRes = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(sp.canonicalName)}`);
    if (wikiRes.ok) {
      const wikiData = await wikiRes.json();
      if (wikiData.thumbnail && wikiData.thumbnail.source) {
        return wikiData.thumbnail.source;
      }
    }
  } catch (_) {}

  // 2. Check GBIF Occurrence Media for a museum specimen or field photo
  try {
    const occRes = await fetch(`https://api.gbif.org/v1/occurrence/search?taxonKey=${sp.key}&mediaType=StillImage&limit=1`);
    if (occRes.ok) {
      const occData = await occRes.json();
      const media = occData.results?.[0]?.media?.[0];
      if (media && media.identifier && media.identifier.startsWith("http")) {
        return media.identifier;
      }
    }
  } catch (_) {}

  return null;
}

async function fetchLatestAnimalSpecies(forceRefresh = false) {
  const statusText = document.getElementById("status-text");
  const statusDot = document.getElementById("status-dot");

  if (!forceRefresh) {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS && cached.items?.length) {
        speciesList = cached.items;
        statusText.textContent = `Synced with GBIF • Last checked ${new Date(cached.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
        renderCarousel();
        return;
      }
    } catch (_) {}
  }

  statusText.textContent = "Querying GBIF taxonomic backbone for latest animal entries...";
  statusDot.style.background = "#f4b942";

  try {
    const currentYear = new Date().getFullYear();
    let candidates = [];

    // Query current year first; if early in the year and fewer than 10 are indexed, also check previous year
    for (const yr of [currentYear, currentYear - 1]) {
      const endpoint = `https://api.gbif.org/v1/species/search?highertaxonKey=1&rank=SPECIES&status=ACCEPTED&q=${yr}&limit=50`;
      const res = await fetch(endpoint);
      if (!res.ok) continue;
      const data = await res.json();

      const filtered = (data.results || []).filter(item =>
        item.kingdom === "Animalia" &&
        item.canonicalName &&
        item.canonicalName.includes(" ") &&
        item.authorship &&
        item.authorship.includes(String(yr))
      );

      candidates = candidates.concat(filtered);
      if (candidates.length >= 10) break;
    }

    // Deduplicate by canonicalName and sort descending by GBIF key (newest entries first)
    const uniqueMap = new Map();
    for (const item of candidates) {
      if (!uniqueMap.has(item.canonicalName)) {
        uniqueMap.set(item.canonicalName, item);
      }
    }

    const topTen = Array.from(uniqueMap.values())
      .sort((a, b) => b.key - a.key)
      .slice(0, 10);

    if (!topTen.length) throw new Error("No recent species returned");

    // Resolve images concurrently
    const enriched = await Promise.all(
      topTen.map(async (sp) => ({
        ...sp,
        imageUrl: await resolveSpeciesImage(sp)
      }))
    );

    speciesList = enriched;
    localStorage.setItem(CACHE_KEY, JSON.stringify({ timestamp: Date.now(), items: speciesList }));

    statusDot.style.background = "#52c48a";
    statusText.textContent = `Live from GBIF Backbone Taxonomy • Updated just now`;
    currentIndex = 0;
    renderCarousel();
  } catch (err) {
    speciesList = FALLBACK_SPECIES;
    statusDot.style.background = "#e07a5f";
    statusText.textContent = "Offline preview mode — click Sync Database when online";
    renderCarousel();
  }
}

function renderCarousel() {
  const track = document.getElementById("track");
  const dots = document.getElementById("dots");
  track.innerHTML = "";
  dots.innerHTML = "";

  speciesList.forEach((sp, idx) => {
    const group = getGroupInfo(sp);
    const slide = document.createElement("article");
    slide.className = "slide";

    const storyHtml = currentMode === "explorer"
      ? `Meet <strong>${sp.canonicalName}</strong>! Scientists just added this newly identified creature to the global tree of life. It is ${group.kidDesc}`
      : `Formally cataloged in the GBIF Backbone Taxonomy under family <strong>${sp.family || "Incertae sedis"}</strong> (Order <strong>${sp.order || "Unknown"}</strong>). ${sp.publishedIn ? `Published in: <em>${sp.publishedIn}</em>.` : "Indexed via ZooBank / Plazi taxonomic treatment feeds."}`;

    const visualHtml = sp.imageUrl
      ? `<img src="${sp.imageUrl}" alt="${sp.canonicalName}" loading="lazy" />`
      : `<div class="illustration-wrap">
           <span class="emoji-hero" aria-hidden="true">${group.emoji}</span>
           <span>Awaiting field photo • Specimen #${sp.key}</span>
         </div>`;

    slide.innerHTML = `
      <div class="visual-pane">
        <span class="rank-badge">#${idx + 1} Latest Discovery</span>
        ${visualHtml}
        <span class="group-pill">${group.emoji} ${group.label}</span>
      </div>
      <div class="info-pane">
        <div>
          <h2 class="species-title">${sp.canonicalName}</h2>
          <div class="authorship">Described by ${sp.authorship || "Taxonomic Authority"}</div>

          <div class="taxonomy-chips">
            <span class="chip"><strong>Phylum:</strong> ${sp.phylum || "Animalia"}</span>
            <span class="chip"><strong>Class:</strong> ${sp.class || "—"}</span>
            <span class="chip"><strong>Order:</strong> ${sp.order || "—"}</span>
            <span class="chip"><strong>Family:</strong> ${sp.family || "—"}</span>
          </div>
        </div>

        <div class="story-box">${storyHtml}</div>

        <div class="clue-drawer" onclick="this.classList.toggle('open')">
          <div class="clue-header">
            <span>🔍 Tap to decode its scientific name</span>
            <span>+</span>
          </div>
          <div class="clue-body">${decodeSpeciesName(sp)}</div>
        </div>

        <div class="card-footer">
          <span>GBIF Taxon ID: ${sp.key}</span>
          <a href="https://www.gbif.org/species/${sp.key}" target="_blank" rel="noopener noreferrer">View official record ↗</a>
        </div>
      </div>
    `;

    track.appendChild(slide);

    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = `dot ${idx === currentIndex ? "active" : ""}`;
    dot.setAttribute("aria-label", `Go to species ${idx + 1}`);
    dot.addEventListener("click", () => goToSlide(idx));
    dots.appendChild(dot);
  });

  updateNavState();
}

function goToSlide(index) {
  const total = speciesList.length;
  if (!total) return;
  currentIndex = (index + total) % total;
  const track = document.getElementById("track");
  track.scrollTo({ left: track.clientWidth * currentIndex, behavior: "smooth" });
  updateNavState();
}

function updateNavState() {
  document.getElementById("slide-counter").textContent = `${currentIndex + 1} / ${speciesList.length}`;
  document.querySelectorAll(".dot").forEach((d, i) => {
    d.classList.toggle("active", i === currentIndex);
  });
}

// Event Listeners
document.getElementById("prev-btn").addEventListener("click", () => goToSlide(currentIndex - 1));
document.getElementById("next-btn").addEventListener("click", () => goToSlide(currentIndex + 1));
document.getElementById("btn-sync").addEventListener("click", () => fetchLatestAnimalSpecies(true));

document.getElementById("btn-explorer").addEventListener("click", (e) => {
  currentMode = "explorer";
  e.target.classList.add("active");
  document.getElementById("btn-scientist").classList.remove("active");
  renderCarousel();
  goToSlide(currentIndex);
});

document.getElementById("btn-scientist").addEventListener("click", (e) => {
  currentMode = "scientist";
  e.target.classList.add("active");
  document.getElementById("btn-explorer").classList.remove("active");
  renderCarousel();
  goToSlide(currentIndex);
});

// Keyboard arrow support
window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") goToSlide(currentIndex - 1);
  if (e.key === "ArrowRight") goToSlide(currentIndex + 1);
});

// Sync dots when user swipes on touch devices
let scrollTimeout;
document.getElementById("track").addEventListener("scroll", (e) => {
  clearTimeout(scrollTimeout);
  scrollTimeout = setTimeout(() => {
    const width = e.target.clientWidth;
    if (width > 0) {
      currentIndex = Math.round(e.target.scrollLeft / width);
      updateNavState();
    }
  }, 80);
});

// Initialize on page load
fetchLatestAnimalSpecies(false);