const rows = [
  {
    repo: "microsoft/vscode",
    number: 78142,
    title: "terminal: preserve cell width when a prompt wraps",
    mergeStateStatus: "BEHIND",
    reviewDecision: "APPROVED",
    failingChecks: [],
  },
  {
    repo: "facebook/react",
    number: 41209,
    title: "devtools: make hydration warnings link to the owning component",
    mergeStateStatus: "UNSTABLE",
    reviewDecision: "APPROVED",
    failingChecks: ["lint / prettier", "test (node 20)"],
  },
  {
    repo: "netflix/lemur",
    number: 593,
    title: "cache: avoid evicting a renewed playback lease",
    mergeStateStatus: "DIRTY",
    reviewDecision: "CHANGES_REQUESTED",
    failingChecks: [],
  },
  {
    repo: "aws/aws-cli",
    number: 9484,
    title: "s3: expose checksum mode in generated waiters",
    mergeStateStatus: "CLEAN",
    reviewDecision: "REVIEW_REQUIRED",
    failingChecks: [],
  },
  {
    repo: "teslamotors/road-runner",
    number: 2271,
    title: "docs: clarify the battery storage degradation example",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    failingChecks: [],
  },
  {
    repo: "anthropics/anthropic-sdk-python",
    number: 1338,
    title: "client: preserve request ids across automatic retries",
    mergeStateStatus: "BLOCKED",
    reviewDecision: "REVIEW_REQUIRED",
    failingChecks: [],
  },
  {
    repo: "adobe/helix-pipeline-services",
    number: 887,
    title: "ci: surface a failed smoke deployment in the run summary",
    mergeStateStatus: "HAS_HOOKS",
    reviewDecision: "APPROVED",
    failingChecks: [],
  },
  {
    repo: "nvidia/nemo-toolkit",
    number: 11028,
    title: "tokenizer: make special-token offsets explicit in the API",
    mergeStateStatus: "UNKNOWN",
    reviewDecision: null,
    failingChecks: ["unit / tokenizer-cuda"],
  },
  {
    repo: "jpmorganchase/python-security",
    number: 670,
    title: "policy: explain the default severity for missing headers",
    mergeStateStatus: "DIRTY",
    reviewDecision: "APPROVED",
    failingChecks: [],
  },
];
const $ = (s) => document.querySelector(s),
  checked = new Set();
let filter = 0,
  selected = rows[0];
function requestLabel(p) {
  return `${p.repo} #${p.number}`;
}

function render() {
  const input = $("input").value.trim().toLowerCase();
  // Use the exact owner/repo#number match for pasted links, including PR tabs.
  const link = input.match(
    /^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/,
  );
  const query = link
    ? `${link[1]}#${link[2]}`
    : input.replace(/\s+(?=#\d+$)/, " ");
  const matches = rows.filter(
    (p) =>
      [
        true,
        p.failingChecks.length,
        p.reviewDecision === "APPROVED",
        p.reviewDecision !== "APPROVED",
      ][filter] &&
      (requestLabel(p).toLowerCase().includes(query) ||
        `${p.repo}#${p.number}`.toLowerCase() === query ||
        `${p.repo} ${p.title} ${p.number}`.toLowerCase().includes(query)),
  );
  if (!matches.includes(selected)) selected = matches[0];
  document
    .querySelectorAll("nav button")
    .forEach((b, i) => b.setAttribute("aria-pressed", String(filter === i)));
  $("#count").textContent = matches.length + " of " + rows.length + " requests";
  $("#list").replaceChildren();
  for (const p of matches) {
    const b = document.createElement("button");
    b.setAttribute("aria-pressed", String(selected === p));
    const label =
      p.reviewDecision === "APPROVED"
        ? "Approved"
        : p.reviewDecision === "CHANGES_REQUESTED"
          ? "Changes"
          : "Review";
    b.innerHTML = `<span><small>${requestLabel(p)}</small>${checked.has(p) ? "✓ " : ""}${p.title}</span><em class="${label === "Approved" ? "ok" : ""}">${label}</em>`;
    b.onclick = () => {
      selected = p;
      render();
      // Rendering replaces the selected button. Follow the details on
      // stacked screens and keep the selected row focused on wider ones.
      if (window.matchMedia("(max-width: 780px)").matches) {
        const heading = $("#detail h2");
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        const detail = $("#detail");
        // Centering a tall panel would put its focused title above the viewport.
        detail.scrollIntoView({
          block: detail.offsetHeight > window.innerHeight ? "start" : "center",
        });
      } else {
        $("#list [aria-pressed=true]").focus({ preventScroll: true });
      }
    };
    $("#list").append(b);
  }
  const p = selected;
  if (!p) {
    $("#detail").textContent = "No matches. Try a shorter query or choose All.";
    return;
  }
  $("#detail").innerHTML =
    `<small>INSPECT / #${p.number}</small><h2>${p.title}</h2><p>Branch · ${p.mergeStateStatus.toLowerCase()}</p><p>Review · ${(p.reviewDecision || "none").toLowerCase().replaceAll("_", " ")}</p><p>${p.failingChecks.length ? "Failing · " + p.failingChecks.join(", ") : "No recorded failures"}</p><button>${checked.has(p) ? "Undo local check" : "Mark checked locally"}</button>`;
  $("#detail button").onclick = () => {
    if (checked.has(p)) checked.delete(p);
    else checked.add(p);
    render();
    $("#detail button").focus({ preventScroll: true });
  };
}
document.querySelectorAll("nav button").forEach(
  (b, i) =>
    (b.onclick = () => {
      filter = i;
      render();
    }),
);
$("input").oninput = render;
render();
