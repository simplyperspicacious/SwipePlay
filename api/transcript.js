export default async function handler(req, res) {
  // Add CORS headers for local testing flexibility
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { id } = req.query;
  
  if (!id) {
    return res.status(400).json({ error: 'Missing YouTube Video ID (id)' });
  }

  try {
    const { YoutubeTranscript } = await import('youtube-transcript');
    const transcript = await YoutubeTranscript.fetchTranscript(id);
    
    // Combine chunks
    const fullText = transcript.map(t => t.text).join(' ');
    
    return res.status(200).json({ text: fullText });
  } catch (error) {
    console.warn(`Transcript unavailable for ${id}:`, error.message);
    return res.status(404).json({ error: 'Transcript unavailable or disabled for this video.' });
  }
}
