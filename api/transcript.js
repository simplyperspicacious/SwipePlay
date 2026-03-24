import https from 'https';

// Server-side HTTP fetch helper — no CORS, no rate limits
function httpsGet(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      }
    }, res => {
      // Follow redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(httpsGet(res.headers.location));
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(12000, () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { id } = req.query;
  if (!id) return res.status(400).json({ error: 'Missing video id' });

  try {
    // 1. Fetch the YouTube watch page server-side (no CORS restrictions)
    const page = await httpsGet(`https://www.youtube.com/watch?v=${id}`);
    if (page.status !== 200) {
      return res.status(502).json({ error: `YouTube returned HTTP ${page.status}` });
    }

    // 2. Extract ytInitialPlayerResponse from the page HTML
    const marker = 'ytInitialPlayerResponse = ';
    const markerIdx = page.body.indexOf(marker);
    if (markerIdx === -1) {
      return res.status(404).json({ error: 'No player response found in page' });
    }
    const jsonStart = markerIdx + marker.length;

    // YouTube terminates this JSON with };var  before the next variable
    let jsonEnd = -1;
    for (const end of ['};var ', '};\n\nvar ', '};(function', '};\n\n//']) {
      const idx = page.body.indexOf(end, jsonStart);
      if (idx !== -1 && (jsonEnd === -1 || idx < jsonEnd)) jsonEnd = idx + 1;
    }
    if (jsonEnd === -1) jsonEnd = page.body.indexOf(';</script>', jsonStart);
    if (jsonEnd === -1) return res.status(500).json({ error: 'Could not find JSON boundary' });

    const playerResponse = JSON.parse(page.body.substring(jsonStart, jsonEnd));

    // 3. Get caption tracks
    const captionTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!captionTracks?.length) {
      return res.status(404).json({ error: 'No captions available for this video' });
    }

    // 4. Prefer manual English > auto-generated English > any available track
    const track =
      captionTracks.find(t => t.languageCode === 'en' && !t.kind) ||
      captionTracks.find(t => t.languageCode?.startsWith('en')) ||
      captionTracks[0];

    // 5. Fetch the actual caption content
    const captionRes = await httpsGet(track.baseUrl + '&fmt=json3');
    if (captionRes.status !== 200) {
      return res.status(502).json({ error: 'Failed to fetch caption data' });
    }
    const captionData = JSON.parse(captionRes.body);

    // 6. Parse caption events into clean plain text
    const text = captionData.events
      ?.filter(e => e.segs)
      .map(e => e.segs.map(s => s.utf8 ?? '').join(''))
      .join(' ')
      .replace(/\n/g, ' ')
      .trim();

    if (!text || text.length < 80) {
      return res.status(404).json({ error: 'Captions are empty or too short' });
    }

    return res.status(200).json({ text, lang: track.languageCode });

  } catch (err) {
    console.error(`Transcript error for ${id}:`, err.message);
    return res.status(500).json({ error: err.message });
  }
}
