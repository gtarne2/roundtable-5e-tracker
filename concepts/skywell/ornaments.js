"use strict";

// The same marks are inked on the paper and engraved on the inspector.
const marks = {
  lotus: '<path d="M12 19Q5 14 12 3Q19 14 12 19ZM12 19Q4 18 4 7L9 10M12 19Q20 18 20 7L15 10M6 14L1 12Q4 21 12 19Q20 21 23 12L18 14M8 21H16"/>',
  compass: '<circle cx="12" cy="12" r="8.3"/><path fill="currentColor" stroke="none" d="M3 3L12 9L21 3L15 12L21 21L12 15L3 21L9 12Z"/><path fill="currentColor" stroke="none" d="M12 0L14.3 9.7L24 12L14.3 14.3L12 24L9.7 14.3L0 12L9.7 9.7Z"/><path stroke="none" fill="var(--gem,#ffeac0)" d="M12 5L12 12L10 10ZM19 12L12 12L14 10ZM12 19L12 12L14 14ZM5 12L12 12L10 14Z"/>',
  tower: '<path d="M5 21H19L18 19V12L20 9V3H17V6H14V3H10V6H7V3H4V9L6 12V19ZM6 12H18M4 9H20M10 21V17A2 2 0 0 1 14 17V21M6 18H8M16 18H18"/>',
  ogre: '<path d="M6 10Q2 8 3 3Q5 7 8 6L12 7L16 6Q19 7 21 3Q22 8 18 10L20 13L17 17L16 20L12 22L8 20L7 17L4 13ZM7 11L10 13M17 11L14 13M8 17L9 15L10 18L12 17L14 18L15 15L16 17"/>',
  shield: '<path d="M12 2C15 4 18 5 21 5C21 14 17 19 12 22C7 19 3 14 3 5C6 5 9 4 12 2ZM12 6L17.5 8Q17 15 12 18Q7 15 6.5 8ZM12 6V18M7 10H17"/>',
  crown: '<path d="M3 8L8 12L12 4L16 12L21 8L18 19H6ZM6 16H18M2 6H2.2M12 2H12.2M22 6H22.2M12 11V12"/>',
  leaf: '<path d="M2 22L16 8M7 17Q2 12 10 7Q16 3 22 3L19 10L16 11H19Q15 20 7 17ZM11 12L11 9"/>',
  eye: '<path d="M1 12Q12-2 23 12Q12 26 1 12Z"/><circle cx="12" cy="12" r="4"/><path d="M12 10V14"/>',
  sun: '<circle cx="12" cy="12" r="5"/><path d="M12 1V5M12 19V23M1 12H5M19 12H23M4 4L7 7M17 17L20 20M20 4L17 7M7 17L4 20M8 2L9 4M16 2L15 4M8 22L9 20M16 22L15 20M2 8L4 9M2 16L4 15M22 8L20 9M22 16L20 15"/>',
  moon: '<path d="M13 2A10 10 0 1 0 22 15Q10 18 13 2ZM18 3V10M15 6.5H21M21 10V12M20 11H22"/>',
  fire: '<path d="M7 4C9 9 3 10 4 16A8 8 0 0 0 20 15Q20 10 17 7Q17 10 15 11Q17 5 11 2Q12 7 9 10Q10 6 7 4ZM11 21Q7 18 12 13Q12 16 15 17Q17 20 13 21"/>',
  wind: '<path d="M2 9H13A3 3 0 1 0 10 6M4 13H19A3 3 0 1 0 16 10M2 17H12A2.5 2.5 0 1 1 9.5 19"/>',
  fang: '<path d="M4 4L9 7H15L20 4L19 11L21 15L17 16L12 22L7 16L3 15L5 11ZM7 11L10 13M17 11L14 13M10 17H14L12 18Z"/>',
  skull: '<path d="M7 17Q3 17 3 12A9 9 0 0 1 21 12Q21 17 17 17V21H7ZM10 21V18M14 21V18M12 14V15"/><circle cx="8" cy="11" r="2"/><circle cx="16" cy="11" r="2"/>',
  star: '<path d="M12 1L15 9L23 12L15 15L12 23L9 15L1 12L9 9Z"/>',
  book: '<path d="M2 4Q7 3 12 6Q17 3 22 4V20Q17 19 12 22Q7 19 2 20ZM12 6V22M5 8L9 9M5 12L9 13M15 9L19 8M15 13L19 12"/>',
  arrow: '<path d="M2 12H22M14 5L22 12L14 19M2 9L5 12L2 15"/>',
  close: '<path d="M4 4L20 20M4 20L20 4"/>',
  left: '<path d="M15 5L8 12L15 19"/>',
  right: '<path d="M9 5L16 12L9 19"/>',
  undo: '<path d="M4 4V11H11M4 11A8.5 8.5 0 1 1 6 18"/>',
  group: '<circle cx="10" cy="8" r="4"/><path d="M2 20Q3 14 10 14Q17 14 18 20M17 5Q23 8 17 11M19 14Q22 16 22.5 19"/>',
  screen: '<rect x="2" y="4" width="20" height="14" rx="1.5"/><path d="M12 18V21M8 21H16"/>',
  expand: '<path d="M4 10V4H10M14 4H20V10M4 14V20H10M14 20H20V14"/>',
  shrink: '<path d="M3 9H9V3M15 3V9H21M3 15H9V21M15 21V15H21"/>',
  mute: '<path d="M3 9H7L13 4V20L7 15H3ZM17 10L22 15M22 10L17 15"/>',
  volume: '<path d="M2 9H6L12 4V20L6 15H2ZM16 8Q20 12 16 16M19 5Q26 12 19 19"/>',
  edit: '<path d="M4 15L17 2L22 7L9 20L2 22ZM14 5L19 10M4 15L9 20"/>',
  focus: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1V6M12 18V23M1 12H6M18 12H23"/>',
  die: '<path d="M12 1L22 7V17L12 23L2 17V7ZM12 5L5 16H19ZM12 1V5M5 16L2 17M19 16L22 17M2 7L12 5L22 7L19 16L12 23L5 16L2 7"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${marks[name] || marks.star}</svg>`;
}

function rosette(count, radius) {
  const petals = Array.from({length: count}, (_, index) => `
    <g transform="rotate(${index * 360 / count})">
      <path d="M-9 -${radius}Q-8 -40 0 -47Q8 -40 9 -${radius}"/>
      <path d="M-2 -38L0 -43L2 -38L0 -35Z" fill="currentColor" stroke="none"/>
      <circle cy="-49" r=".7"/>
    </g>`);
  return `<svg class="flower" viewBox="-50 -50 100 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width=".58">
    <circle r="${radius + 1}"/><circle r="${radius - 1.5}"/>${petals.join("")}</svg>`;
}

// Use the same marks on the water, the turn order and the footer.
function turnMark(acting, aimed) {
  const star = acting ? '<span class="actor-mark">' + icon("star") + '</span>' : "";
  const sight = aimed ? '<span class="target-mark">' + icon("focus") + '</span>' : "";
  return star + sight;
}

function turnHeading(role) {
  return '<span class="overline">' + turnMark(role === "Acting", role === "Target") + role + '</span>';
}

// The hit region includes the caption. Its hint always describes the
// next click, including when a target changes underneath a still pointer.
function hintAfterTarget(event, button) {
  if (event.pointerType !== "touch" || button.classList.contains("aimed")) return;
  const current = document.querySelector('.float.aimed[data-id="' + button.dataset.id + '"]');
  if (current && current !== button) current.classList.add("tap-again");
}

function installPoolHints() {
  const tip = document.getElementById("tip");
  const hide = () => { tip.hidden = true; };
  const show = event => {
    if (event.pointerType === "touch") return;
    const button = event.target.closest('#tools > button,.float,.waiting,#order > button,#round,footer [data-action=end],.slots button,.identity button,.member button');
    hide();
    if (!button || button.disabled || document.querySelector("dialog[open]")) return;
    const label = button.getAttribute("aria-label");
    if (!label) return;
    const rect = button.getBoundingClientRect();
    tip.dataset.role="";
    if(button.matches(".float")&&document.body.classList.contains("moonlit")){
      const [name,...info]=label.split(" · ");
      const role=button.matches(".active")?"actor":button.matches(".aimed")?"target":"";
      tip.dataset.role=role;
      tip.innerHTML='<span class="nameInk">'+escapeText(name)+'</span><span class="intent">'+escapeText(info.join(" · "))+'</span>';
    }else tip.textContent=label;
    tip.hidden = false;
    const left = rect.left + (rect.width - tip.offsetWidth) / 2;
    tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, left)) + "px";
    tip.style.top = (rect.top > tip.offsetHeight + 14 ? rect.top - tip.offsetHeight - 10 : rect.bottom + 10) + "px";
  };
  document.addEventListener("pointerover", show);
  document.addEventListener("pointerout", hide);
  document.addEventListener("pointerdown", () => {
    hide();
    document.querySelector(".tap-again")?.classList.remove("tap-again");
  });
  document.addEventListener("focusin", event => {
    if (event.target.matches(":focus-visible")) show(event);
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("keydown", hide);
}
