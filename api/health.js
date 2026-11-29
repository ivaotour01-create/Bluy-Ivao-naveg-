'use strict';

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Método não permitido.' });
  }
  return res.status(200).json({
    service: 'IVÃO NAVEG · AISWEB proxy',
    configured: Boolean(process.env.AISWEB_API_KEY && process.env.AISWEB_API_PASS),
    credentials: {
      apiKeyConfigured: Boolean(process.env.AISWEB_API_KEY),
      apiPassConfigured: Boolean(process.env.AISWEB_API_PASS)
    },
    authenticationTested: false,
    checkedAt: new Date().toISOString()
  });
};
