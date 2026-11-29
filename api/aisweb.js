'use strict';

const ALLOWED_AREAS = new Set(['met', 'notam', 'rotaer', 'cartas']);
const ALLOWED_PARAMS = new Set([
  'IcaoCode', 'icaoCode', 'type', 'aero', 'especie', 'tipo', 'name', 'dt',
  'use', 'rowstart', 'rowend', 'city', 'uf'
]);
const ICAO = /^[A-Z0-9]{4}$/;
const clean = value => String(value ?? '').trim();

function sendError(res, status, error, detail) {
  return res.status(status).json({ error, detail, source: 'IVÃO NAVEG / AISWEB' });
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Vary', 'Accept');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'Método não permitido.');
  }

  const apiKey = process.env.AISWEB_API_KEY;
  const apiPass = process.env.AISWEB_API_PASS;
  if (!apiKey || !apiPass) {
    return sendError(res, 503, 'Credenciais AISWEB não configuradas no ambiente seguro da Vercel.');
  }

  const area = clean(req.query?.area).toLowerCase();
  if (!ALLOWED_AREAS.has(area)) return sendError(res, 400, 'Área AISWEB não permitida.');

  const params = new URLSearchParams();
  params.set('apiKey', apiKey);
  params.set('apiPass', apiPass);
  params.set('area', area);

  for (const [key, raw] of Object.entries(req.query || {})) {
    if (key === 'area' || !ALLOWED_PARAMS.has(key)) continue;
    const value = clean(Array.isArray(raw) ? raw[0] : raw);
    if (!value) continue;
    if (value.length > 120) return sendError(res, 400, `Parâmetro ${key} muito longo.`);
    params.set(key, value);
  }

  // Validação por serviço: reduz consultas acidentais e mantém os parâmetros dentro do escopo.
  if (area === 'met') {
    const code = clean(req.query?.IcaoCode || req.query?.icaoCode).toUpperCase();
    const type = clean(req.query?.type).toLowerCase();
    if (!ICAO.test(code) || !['metar', 'taf'].includes(type)) {
      return sendError(res, 400, 'Para MET/TAF informe ICAO válido e type=metar ou type=taf.');
    }
    if (req.query?.IcaoCode) params.set('IcaoCode', code);
    else params.set('icaoCode', code);
    params.set('type', type);
  }
  if (area === 'notam') {
    const code = clean(req.query?.IcaoCode || req.query?.icaoCode).toUpperCase();
    if (!ICAO.test(code)) return sendError(res, 400, 'Informe um indicativo ICAO válido para NOTAM.');
    if (req.query?.IcaoCode) params.set('IcaoCode', code);
    else params.set('icaoCode', code);
  }
  if (area === 'rotaer') {
    const code = clean(req.query?.aero).toUpperCase();
    if (code && !ICAO.test(code)) return sendError(res, 400, 'O filtro ROTAER deve ser um indicativo ICAO de quatro caracteres.');
    if (!code) return sendError(res, 400, 'Informe o indicativo ICAO do aeródromo.');
    params.set('aero', code);
  }
  if (area === 'cartas') {
    const species = clean(req.query?.especie).toUpperCase();
    const type = clean(req.query?.tipo).toUpperCase();
    const code = clean(req.query?.icaoCode).toUpperCase();
    const allowedTypes = { IFR: ['ADC','AOC','ARC','ATCSMAC','GMC','IAC','LC','OTR','PATC','PDC','SID','STAR','VAC'], VFR: ['CAP','CIAP','CINAV','CNAV','CV','REA','REAST','REH','REUL','WAC'], ROTA: ['ENRC'] };
    if (!['IFR', 'VFR', 'ROTA'].includes(species)) return sendError(res, 400, 'Selecione a espécie IFR, VFR ou ROTA.');
    if (!allowedTypes[species].includes(type)) return sendError(res, 400, 'Selecione um tipo válido para a espécie escolhida.');
    if (code && !ICAO.test(code)) return sendError(res, 400, 'O indicativo ICAO deve conter quatro caracteres.');
    params.set('especie', species);
    if (type) params.set('tipo', type);
    if (code) params.set('icaoCode', code);
    if (!params.has('use')) params.set('use', '0');
  }

  // URL documentada pelo DECEA. Pode ser ajustada sem alterar o código, se o DECEA orientar outro gateway.
  const base = process.env.AISWEB_API_URL || 'https://api.decea.mil.br/aisweb/';
  let target;
  try {
    target = new URL(base);
    if (target.protocol !== 'https:') return sendError(res, 500, 'AISWEB_API_URL deve utilizar HTTPS.');
    for (const [k, v] of params) target.searchParams.set(k, v);
  } catch (_) {
    return sendError(res, 500, 'Endereço do serviço AISWEB inválido.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);
  try {
    const upstream = await fetch(target.toString(), {
      method: 'GET',
      headers: { Accept: 'application/xml, text/xml;q=0.9, */*;q=0.5' },
      signal: controller.signal,
      redirect: 'follow'
    });
    const body = await upstream.text();
    if (!upstream.ok) {
      return sendError(res, upstream.status, `AISWEB respondeu HTTP ${upstream.status}.`, body.slice(0, 1200));
    }
    if (!body.trim()) return sendError(res, 502, 'AISWEB retornou resposta vazia.');
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/xml; charset=utf-8');
    res.setHeader('X-IVAO-Data-Source', 'DECEA AISWEB');
    res.setHeader('X-IVAO-Fetched-At', new Date().toISOString());
    return res.status(200).send(body);
  } catch (error) {
    const message = error?.name === 'AbortError' ? 'Tempo limite ao consultar o AISWEB.' : 'Falha de comunicação com o AISWEB.';
    return sendError(res, 502, message, process.env.NODE_ENV === 'development' ? String(error) : undefined);
  } finally {
    clearTimeout(timeout);
  }
};
