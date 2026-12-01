/* Utilidades HTTP comuns às funções da Vercel: erros padronizados,
   leitura de corpo JSON com limite de tamanho e IP do cliente. */

export const LIMITE_CORPO_BYTES = 10 * 1024;

/* Erro com status HTTP e código do contrato ({ erro, mensagem }) */
export class HttpErro extends Error {
  constructor(status, codigo, mensagem, extras) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
    this.extras = extras || null;
  }
}

export function responderJson(res, status, corpo) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(corpo));
}

export function responderVazio(res, status) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

export function responderErro(res, status, codigo, mensagem, extras) {
  responderJson(res, status, Object.assign({ erro: codigo, mensagem: mensagem }, extras || {}));
}

/* Converte qualquer exceção em resposta. Erro inesperado vira 500 sem detalhes para o cliente. */
export function tratarErro(res, err) {
  if (err instanceof HttpErro) {
    responderErro(res, err.status, err.codigo, err.message, err.extras);
    return;
  }
  console.error('[api] erro inesperado:', err && err.stack ? err.stack : err);
  responderErro(res, 500, 'interno', 'Erro interno. Tente novamente em instantes.');
}

/* Garante o método; responde 405 com o cabeçalho Allow nos demais */
export function exigirMetodo(req, res, permitidos) {
  if (permitidos.indexOf(req.method) !== -1) return true;
  res.setHeader('Allow', permitidos.join(', '));
  responderErro(res, 405, 'metodo_nao_permitido', 'Método não permitido.');
  return false;
}

function corpoGrande() {
  return new HttpErro(413, 'corpo_grande', 'Requisição grande demais.');
}

function corpoInvalido() {
  return new HttpErro(400, 'entrada_invalida', 'Corpo da requisição inválido.');
}

function lerStream(req, limite) {
  return new Promise(function (resolve, reject) {
    var partes = [];
    var total = 0;
    var encerrado = false;
    req.on('data', function (parte) {
      if (encerrado) return;
      total += parte.length;
      if (total > limite) {
        encerrado = true;
        reject(corpoGrande());
        return;
      }
      partes.push(parte);
    });
    req.on('end', function () { if (!encerrado) resolve(Buffer.concat(partes).toString('utf8')); });
    req.on('error', function (e) { if (!encerrado) { encerrado = true; reject(e); } });
  });
}

/* Lê o corpo como objeto JSON. A Vercel já entrega req.body parseado quando o
   Content-Type é JSON; em outros ambientes lemos o stream. Limite: 10 KB. */
export async function lerCorpoJson(req, limite) {
  limite = limite || LIMITE_CORPO_BYTES;
  var declarado = Number(req.headers && req.headers['content-length']);
  if (declarado && declarado > limite) throw corpoGrande();

  var bruto = req.body;
  if (bruto === undefined && typeof req.on === 'function') bruto = await lerStream(req, limite);
  if (Buffer.isBuffer(bruto)) bruto = bruto.toString('utf8');

  if (typeof bruto === 'string') {
    if (Buffer.byteLength(bruto, 'utf8') > limite) throw corpoGrande();
    if (!bruto.trim()) return {};
    try { bruto = JSON.parse(bruto); } catch (e) { throw corpoInvalido(); }
  } else if (bruto && typeof bruto === 'object') {
    if (Buffer.byteLength(JSON.stringify(bruto), 'utf8') > limite) throw corpoGrande();
  } else if (bruto == null) {
    return {};
  }

  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) throw corpoInvalido();
  return bruto;
}

/* IP do cliente: primeiro valor de x-forwarded-for, depois x-real-ip */
export function obterIp(req) {
  var h = req.headers || {};
  var xff = h['x-forwarded-for'];
  if (Array.isArray(xff)) xff = xff[0];
  if (typeof xff === 'string' && xff.trim()) {
    var primeiro = xff.split(',')[0].trim();
    if (primeiro) return primeiro.slice(0, 64);
  }
  var real = h['x-real-ip'];
  if (Array.isArray(real)) real = real[0];
  if (typeof real === 'string' && real.trim()) return real.trim().slice(0, 64);
  var sock = req.socket && req.socket.remoteAddress;
  return sock ? String(sock).slice(0, 64) : 'desconhecido';
}

/* Lê um parâmetro de query sem depender de req.query (fora da Vercel) */
export function obterQuery(req, nome) {
  if (req.query && typeof req.query[nome] === 'string') return req.query[nome];
  if (req.query && Array.isArray(req.query[nome])) return req.query[nome][0];
  try {
    var url = new URL(req.url || '/', 'http://localhost');
    return url.searchParams.get(nome);
  } catch (e) {
    return null;
  }
}
