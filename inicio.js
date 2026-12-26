/* Roda antes da página aparecer (26/12/2026). Pequeno de propósito.
   1) http → https; 2) quem já tem conta aberta, ou chegou por link de login/cadastro/convite, vê "Carregando" em vez da
   página inicial piscando; 3) carrega as fontes sem segurar a primeira tela. */
(function () {
  if (location.protocol === "http:" && /(^|\.)vitrinecorretores\.com\.br$/.test(location.hostname)) {
    location.replace("https://" + location.host + location.pathname + location.search + location.hash); return;
  }
  var app = false;
  try { app = !!localStorage.getItem("vitrine-session"); } catch (e) { }
  if (app || /access_token=|error_code=|type=recovery|entrar|login|teste|cadastro/.test(location.hash) || /[?&]convite=/.test(location.search)) document.documentElement.classList.add("vai-app");
  var l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&family=Bricolage+Grotesque:opsz,wght@12..96,700..800&family=Plus+Jakarta+Sans:wght@500;700&family=Anton&family=Playfair+Display:wght@700;800&family=Poppins:wght@500;800&family=Unbounded:wght@600;700&display=swap";
  document.head.appendChild(l);
})();
