function validBridgeUrl(value) {
  return typeof value === 'string' && /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,180}\/exec$/.test(value);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false });
  }
  if (!req.headers['content-type']?.startsWith('application/json')) {
    return res.status(415).json({ ok: false });
  }
  const { url, key, ack } = req.body || {};
  if (!validBridgeUrl(url) || typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) ||
      !Array.isArray(ack) || ack.length > 30 || ack.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))) {
    return res.status(400).json({ ok: false, error: 'invalid' });
  }

  try {
    const signal = AbortSignal.timeout(12_000);
    let response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, ack }),
      redirect: 'manual',
      signal,
    });
    if (response.status === 302 || response.status === 303) {
      const location = new URL(response.headers.get('location'));
      if (location.origin !== 'https://script.googleusercontent.com' || location.pathname !== '/macros/echo') {
        return res.status(502).json({ ok: false, error: 'deployment' });
      }
      // Google's Content Service returns JSON from a temporary URL. Never forward credentials to it.
      response = await fetch(location, { redirect: 'error', signal });
    }
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      return res.status(502).json({ ok: false, error: 'deployment' });
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let json = '';
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 30_000) {
        await reader.cancel();
        return res.status(502).json({ ok: false, error: 'bridge' });
      }
      json += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(json + decoder.decode());
    if (result?.ok === false) {
      const error = ['unauthorized', 'busy', 'invalid'].includes(result.error) ? result.error : 'bridge';
      return res.status(200).json({ ok: false, error });
    }
    if (result?.ok !== true || !Array.isArray(result.transactions) || result.transactions.length > 30) {
      return res.status(502).json({ ok: false, error: 'bridge' });
    }
    const transactions = result.transactions.map(({ id, amount, date, shopName }) => ({ id, amount, date, shopName }));
    return res.status(200).json({
      ok: true, transactions, scannedAt: result.scannedAt, scanFailed: result.scanFailed, skipped: result.skipped,
    });
  } catch {
    return res.status(502).json({ ok: false, error: 'bridge' });
  }
};
