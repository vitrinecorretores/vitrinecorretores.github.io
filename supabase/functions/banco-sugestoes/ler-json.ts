// ler-json.ts (15/12/2026) — lê o JSON que a IA devolve mesmo quando vem com defeito pequeno de formato:
// aspas soltas dentro do texto ("comenta "QUERO" aqui"), colchete/chave faltando ou trocado, quebra de linha crua,
// vírgula sobrando e resposta cortada no fim. JSON válido passa direto; o conserto só roda quando o JSON.parse falha.

/** Em `i` há uma aspa dentro de um texto: ela fecha o texto? Olha o que vem depois. */
function fechaTexto(s: string, i: number, ehChave: boolean, dentroDeObjeto: boolean): boolean {
  const resto = s.slice(i + 1, i + 200);
  if (ehChave) return /^\s*:/.test(resto);
  if (/^\s*$/.test(resto)) return true;
  if (/^\s*[}\]]/.test(resto)) return true;
  // vírgula só fecha se depois dela começar mesmo outra chave (objeto) ou outro item (lista)
  return dentroDeObjeto ? /^\s*,\s*("[\w ]{1,40}"\s*:|[}\]])/.test(resto) : /^\s*,\s*["{[\]]/.test(resto);
}

export function consertarJson(s: string): string {
  const pilha: string[] = [];
  let out = "", texto = false, ehChave = false, esperaChave = false;
  const tirarVirgula = () => { out = out.replace(/,\s*$/, ""); };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (texto) {
      if (c === "\\" && i + 1 < s.length) {
        if (/["\\/bfnrtu]/.test(s[i + 1])) { out += c + s[++i]; } else out += "\\\\";
      } else if (c === '"') {
        if (fechaTexto(s, i, ehChave, pilha[pilha.length - 1] === "{")) { out += c; texto = false; } else out += '\\"';
      } else if (c === "\n") out += "\\n";
      else if (c === "\r") continue;
      else if (c === "\t") out += " ";
      else out += c;
      continue;
    }
    if (c === '"') { texto = true; ehChave = pilha[pilha.length - 1] === "{" && esperaChave; out += c; }
    else if (c === "{" || c === "[") {
      // objeto novo onde só cabia uma chave: faltou fechar o objeto anterior
      if (c === "{" && pilha[pilha.length - 1] === "{" && esperaChave && /[}\]",]\s*$/.test(out)) { tirarVirgula(); out += "},"; pilha.pop(); }
      pilha.push(c); esperaChave = c === "{"; out += c;
    } else if (c === "}" || c === "]") {
      const abre = c === "}" ? "{" : "[";
      if (!pilha.includes(abre)) continue;                       // fechamento sobrando
      tirarVirgula();
      while (pilha[pilha.length - 1] !== abre) out += pilha.pop() === "{" ? "}" : "]";   // faltou fechar o de dentro
      pilha.pop(); out += c; esperaChave = false;
      if (!pilha.length) return out;                              // acabou: ignora texto depois do JSON
    } else if (c === ":") { esperaChave = false; out += c; }
    else if (c === ",") { if (!/[,[{]\s*$/.test(out)) out += c; esperaChave = pilha[pilha.length - 1] === "{"; }
    else out += c;
  }
  if (texto) out += '"';
  tirarVirgula();
  while (pilha.length) out += pilha.pop() === "{" ? "}" : "]";
  return out;
}

// deno-lint-ignore no-explicit-any
export function lerJson(texto: string): any {
  const ini = texto.indexOf("{");
  const s = ini >= 0 ? texto.slice(ini) : texto;
  const m = s.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : s); } catch (e) {
    try { return JSON.parse(consertarJson(s)); } catch { throw e; }   // sem conserto: devolve o erro original
  }
}
