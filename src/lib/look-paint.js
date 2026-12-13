export const LOOK = "cerims_look", CHOICE = "cerims_choice", LANDING = "cerims_lang";

// Public pages belong to whichever institution they are about, so this one's look stays off them. Only the
// language is kept: the reader's own choice, or the front page's (which switches by itself).
const PAGES = "^\\/(admin|portal|login|forgot-password|reset-password|assistant)(\\/|$)";
export const isLookPage = (path) => new RegExp(PAGES).test(path);

// Runs in the page's head before anything is painted, and again whenever something changes.
// It is a string because it must run before any of our files have loaded.
export const PAINT = `window.__paintLook=function(){
  var d=document.documentElement,on=/${PAGES}/.test(location.pathname),l={},c={},f;
  try{l=JSON.parse(localStorage.getItem("${LOOK}"))||{};c=JSON.parse(localStorage.getItem("${CHOICE}"))||{};f=localStorage.getItem("${LANDING}")}catch(e){}
  var theme=(l.allowTheme!==false&&c.theme)||l.theme||"light";
  d.classList.toggle("dark",on&&(theme==="dark"||(theme==="system"&&matchMedia("(prefers-color-scheme: dark)").matches)));
  d.lang=on?(l.allowLanguage!==false&&c.language)||l.language||f||"en":location.pathname==="/"?"en":c.language||f||l.language||"en";
  [["brand",l.primaryColor],["side",l.secondaryColor]].forEach(function(p){
    var own=on&&/^#[0-9a-f]{6}$/i.test(p[1]||"");
    if(own){d.style.setProperty("--"+p[0],p[1]);d.setAttribute("data-"+p[0],"")}else{d.style.removeProperty("--"+p[0]);d.removeAttribute("data-"+p[0])}
  });
};window.__paintLook();`;
