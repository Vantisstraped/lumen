// Lumen's built-in MCP server (Model Context Protocol), so any AI app can
// control the editor. Runs in the main process on http://127.0.0.1:<port>/mcp
// using the Streamable HTTP transport (plain JSON responses). Every tool call
// is forwarded to the editor window, which does the actual work.
const http = require('http');

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PORT = 7457;

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description, extra = {}) => ({ type: 'number', description, ...extra });
const bool = (description) => ({ type: 'boolean', description });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TRANSITIONS = ['none', 'dissolve', 'black', 'white', 'slideLeft', 'slideUp', 'wipe', 'zoom', 'blur', 'spin'];
const EFFECTS = ['none', 'shake', 'zoom', 'pulse', 'glitch', 'vhs', 'vignette', 'pixelate', 'flash'];
const ANIMS_IN = ['none', 'fade', 'pop', 'slideUp', 'slideLeft', 'zoom', 'drop', 'typewriter'];
const ANIMS_OUT = ['none', 'fade', 'pop', 'slideDown', 'slideRight', 'zoom'];
const RATIOS = ['16:9', '9:16', '1:1', '4:5', '4:3', '21:9'];
const SFX = ['pop', 'click', 'whoosh', 'swipe', 'ding', 'coin', 'boom', 'drop', 'rise', 'wrong', 'success', 'tick'];
const TRACKS = 't2 = Captions (text), t1 = Text (text, stickers, shapes), v3 = Overlay 2 and v2 = Overlay (video/image/color drawn on top of Main), v1 = Main (video/image/color, magnetic: clips stay back to back), a1 = Audio (sound effects), a2 = Music, a3 = Voiceover';
const SHAPES = ['rect', 'circle', 'triangle', 'star', 'heart', 'diamond', 'hexagon', 'arrow', 'line'];
const MASKS = ['none', 'rounded', 'circle', 'heart', 'star', 'triangle', 'diamond', 'hexagon'];
const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'soft-light', 'hard-light', 'difference', 'luminosity'];
const ANIM_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume'];

const CLIP_PROPS = obj({
  start: num('Start time on the timeline, seconds'),
  dur: num('Duration on the timeline, seconds'),
  in: num('Video/audio only: where in the source file the clip begins, seconds'),
  speed: num('Playback speed 0.1–8 (changes duration)'),
  track: str('Move to another track', { enum: ['t2', 't1', 'v3', 'v2', 'v1', 'a1', 'a2', 'a3'] }),
  blend: str('Blend mode with what is underneath', { enum: BLENDS }),
  mask: str('Cut the clip to a shape (video/image/color)', { enum: MASKS }), maskR: num('Corner roundness for the "rounded" mask, 0–0.5'),
  borderW: num('Border width px around the clip/mask (0 = none)'), borderColor: str('Border colour #rrggbb'),
  chroma: bool('Green screen: remove the key colour (video/image)'), chromaColor: str('Key colour, e.g. #00ff00'),
  chromaTol: num('Green screen strength 0–100'), chromaSoft: num('Green screen edge softness 0–60'),
  shape: str('Shape kind (shape clips)', { enum: SHAPES }), w: num('Shape width (1080p px)'), h: num('Shape height (1080p px)'),
  radius: num('Rectangle corner roundness 0–0.5'), strokeW: num('Shape outline width px'),
  gradient: bool('Color clips: use a gradient'), color2: str('Color clips: second gradient colour'), angle: num('Gradient angle in degrees'),
  opacity: num('0–1'), scale: num('1 = 100%'), x: num('Horizontal offset, fraction of width (-1..1, 0 = centre)'),
  y: num('Vertical offset, fraction of height (-1..1, 0 = centre)'), rotation: num('Degrees'),
  flipH: bool('Mirror horizontally'), flipV: bool('Mirror vertically'),
  cropL: num('Crop left 0–0.45'), cropR: num('Crop right 0–0.45'), cropT: num('Crop top 0–0.45'), cropB: num('Crop bottom 0–0.45'),
  fit: str('Video/image framing', { enum: ['fit', 'fill'] }), bgBlur: bool('Blurred background behind a "fit" clip'),
  fadeIn: num('Fade in seconds'), fadeOut: num('Fade out seconds'), volume: num('0–2 (1 = 100%)'),
  brightness: num('Percent, 100 = normal'), contrast: num('Percent, 100 = normal'), saturation: num('Percent, 100 = normal'),
  warmth: num('0–100'), hue: num('Tint in degrees -180..180'), blur: num('Blur 0–30'),
  effect: str('Visual effect', { enum: EFFECTS }), effectAmt: num('Effect strength 0–100'),
  animIn: str('Entrance animation', { enum: ANIMS_IN }), animOut: str('Exit animation', { enum: ANIMS_OUT }), animDur: num('Animation seconds'),
  text: str('Text content (text clips; emoji for stickers). Use \\n for new lines'),
  font: str('Text font', { enum: ['sans', 'display', 'serif', 'round', 'hand', 'mono'] }),
  size: num('Text size (90 is normal, relative to a 1080p frame)'), color: str('Text colour, #rrggbb'),
  bold: bool('Bold text'), italic: bool('Italic text'), outline: bool('Text outline'), outlineColor: str('#rrggbb'),
  box: bool('Background box behind text'), boxColor: str('#rrggbb'), shadow: bool('Text shadow'),
  align: str('Text alignment', { enum: ['left', 'center', 'right'] }), letter: num('Letter spacing px'),
  hiWord: num('Text: index (from 0) of one word drawn in hiColor and hiScale, for word-by-word captions. -1 = none'),
  hiColor: str('Text: highlight word color'), hiScale: num('Text: highlight word size, 1 = same'),
  outlineW: num('Text: outline width px at 1080p (default scales with size)'),
  shadowX: num('Text: hard shadow x offset px (setting shadowX/shadowY uses a hard shadow)'), shadowY: num('Text: hard shadow y offset px'),
  shadowColor: str('Text: hard shadow color, e.g. rgba(0,0,0,0.45)'),
  boxPad: num('Text: box padding px at 1080p'), boxRadius: num('Text: box corner radius px at 1080p'),
  bgBlurAmt: num('Video/image: blurred-background strength in px (needs bgBlur); default is a softer look'),
  bgDarken: num('Video/image: darken the blurred background by this flat amount, 0–1'),
});

const TOOLS = [
  {
    name: 'get_state',
    description: `Get what Lumen is showing: the open project (media library, every clip with its id/track/timing/settings, playhead, length) or the home screen. Call this first, and again after edits to get clip ids. Tracks: ${TRACKS}.`,
    inputSchema: obj({}),
  },
  { name: 'list_projects', description: 'List saved projects (id, name, aspect ratio, length, last edited).', inputSchema: obj({}) },
  {
    name: 'create_project', description: 'Create a new empty project and open it in the editor.',
    inputSchema: obj({ name: str('Project name'), ratio: str('Canvas shape', { enum: RATIOS }) }, ['name']),
  },
  { name: 'open_project', description: 'Open a saved project in the editor.', inputSchema: obj({ project_id: str('Project id from list_projects') }, ['project_id']) },
  {
    name: 'set_project', description: 'Change the open project: rename, change canvas shape, or background colour.',
    inputSchema: obj({ name: str('New name'), ratio: str('Canvas shape', { enum: RATIOS }), background: str('Background colour #rrggbb') }),
  },
  {
    name: 'import_media',
    description: 'Import video, audio or image files from this computer into the open project by absolute file path. Returns the new media ids. Optionally adds them to the end of the timeline.',
    inputSchema: obj({
      paths: { type: 'array', items: { type: 'string' }, description: 'Absolute file paths' },
      add_to_timeline: bool('Also place each file on the timeline (default false)'),
    }, ['paths']),
  },
  {
    name: 'add_clip',
    description: 'Place an imported media item on the timeline. Video/images default to the end of the Main track (v1); audio defaults to the Music track (a2) at the playhead.',
    inputSchema: obj({
      media_id: str('Media id from get_state'),
      track: str('Track id', { enum: ['v1', 'v2', 'a1', 'a2'] }),
      start: num('Start time, seconds (default: end of Main track for video, playhead otherwise)'),
      duration: num('Optional duration in seconds (trims the clip)'),
      in: num('Optional: start this far into the source file, seconds'),
    }, ['media_id']),
  },
  {
    name: 'add_text',
    description: 'Add a text clip on the Text track. Any clip property (font, size, color, animIn, y…) can be passed in "style".',
    inputSchema: obj({
      text: str('The words to show. Use \\n for new lines'),
      start: num('Start time, seconds (default: playhead)'),
      duration: num('Seconds on screen (default 3)'),
      style: CLIP_PROPS,
    }, ['text']),
  },
  {
    name: 'add_sticker', description: 'Add an emoji sticker on the Text track.',
    inputSchema: obj({ emoji: str('A single emoji, e.g. 🔥'), start: num('Start, seconds'), duration: num('Seconds (default 3)'), style: CLIP_PROPS }, ['emoji']),
  },
  {
    name: 'add_sound_effect', description: 'Add a built-in (free, generated) sound effect on the Audio track.',
    inputSchema: obj({ effect: str('Which sound', { enum: SFX }), start: num('Start, seconds (default: playhead)'), volume: num('0–2') }, ['effect']),
  },
  {
    name: 'add_background',
    description: 'Add a solid colour or gradient clip (an intro card, or a background behind text). Goes on the Main track by default.',
    inputSchema: obj({
      color: str('#rrggbb'), color2: str('Optional second colour: makes a gradient'),
      track: str('Track', { enum: ['v1', 'v2', 'v3'] }), start: num('Start, seconds (default: end of Main track)'), duration: num('Seconds (default 5)'),
      style: CLIP_PROPS,
    }, ['color']),
  },
  {
    name: 'add_shape',
    description: 'Add a shape (rectangle, circle, star, arrow, line…) on the Text track, e.g. a highlight box or an arrow pointing at something.',
    inputSchema: obj({ shape: str('Kind', { enum: SHAPES }), start: num('Start, seconds'), duration: num('Seconds (default 3)'), style: CLIP_PROPS }, ['shape']),
  },
  {
    name: 'add_captions',
    description: 'Add captions (subtitles) on the Captions track. Give exact timed captions, OR a script that Lumen splits and spreads over a time span.',
    inputSchema: obj({
      captions: { type: 'array', items: obj({ text: str('Caption text'), start: num('Seconds'), end: num('Seconds') }, ['text', 'start', 'end']), description: 'Timed captions' },
      script: str('Alternative: the full spoken script'),
      start: num('With script: where captions start (default 0)'), end: num('With script: where they end (default: end of video)'),
      words_per_caption: num('With script: max words per caption (default 6)'),
      style: str('Caption look', { enum: ['classic', 'boxed', 'bold', 'yellow', 'highlight', 'minimal'] }),
      replace: bool('Remove existing captions first (default true)'),
    }),
  },
  {
    name: 'set_keyframe',
    description: `Animate a clip: set a keyframe so a property has this value at this time; Lumen eases smoothly between keyframes. Animatable: ${ANIM_PROPS.join(', ')}. E.g. a slow zoom: scale 1 at the clip start and 1.3 at its end.`,
    inputSchema: obj({
      clip_id: str('Clip id'), prop: str('Property', { enum: ANIM_PROPS }),
      time: num('Timeline time in seconds (must be inside the clip)'), value: num('Value at that time (same units as update_clip)'),
    }, ['clip_id', 'prop', 'time', 'value']),
  },
  {
    name: 'clear_keyframes', description: 'Remove keyframes from a clip (one property, or all).',
    inputSchema: obj({ clip_id: str('Clip id'), prop: str('Only this property', { enum: ANIM_PROPS }) }, ['clip_id']),
  },
  {
    name: 'add_marker', description: 'Add a timeline marker (a note to self, e.g. on a beat).',
    inputSchema: obj({ time: num('Seconds') }, ['time']),
  },
  {
    name: 'auto_bleep',
    description: 'Find swear words in the captions, censor them (F***IN\') and bleep or mute the sound where each is said. Needs captions on the timeline.',
    inputSchema: obj({
      sets: { type: 'array', items: { type: 'string', enum: ['strong', 'slurs', 'mild'] }, description: 'Which words: strong = f-word, slurs, mild = shit/bitch/ass/damn. Default strong + slurs' },
      sound: { type: 'boolean', description: 'true = 1 kHz bleep tone (default), false = mute only' },
    }),
  },
  {
    name: 'update_clip',
    description: 'Change any settings of a clip: timing, speed, position, scale, crop, filters, volume, fades, effect, animations, text and text style. Only the given properties change.',
    inputSchema: obj({ clip_id: str('Clip id from get_state'), props: CLIP_PROPS }, ['clip_id', 'props']),
  },
  {
    name: 'split_clip', description: 'Cut a clip in two at a timeline time. Returns the id of the new second half.',
    inputSchema: obj({ clip_id: str('Clip id (default: the Main-track clip under the time)'), time: num('Timeline time to cut at, seconds') }, ['time']),
  },
  { name: 'delete_clip', description: 'Remove a clip from the timeline.', inputSchema: obj({ clip_id: str('Clip id') }, ['clip_id']) },
  { name: 'duplicate_clip', description: 'Copy a clip (placed right after the original). Returns the new id.', inputSchema: obj({ clip_id: str('Clip id') }, ['clip_id']) },
  {
    name: 'set_transition',
    description: 'Set the transition that plays INTO a Main-track (v1) clip from the clip before it. Use type "none" to remove.',
    inputSchema: obj({ clip_id: str('The second clip of the pair (must be on v1 with a clip right before it)'), type: str('Transition', { enum: TRANSITIONS }), duration: num('Seconds (default 0.6)') }, ['clip_id', 'type']),
  },
  { name: 'extract_audio', description: 'Move a video clip\'s sound onto its own clip on the Audio track (the video is muted). Returns the new audio clip id.', inputSchema: obj({ clip_id: str('Video clip id') }, ['clip_id']) },
  {
    name: 'playback', description: 'Control the player.',
    inputSchema: obj({ action: str('What to do', { enum: ['play', 'pause', 'seek'] }), time: num('For seek: time in seconds') }, ['action']),
  },
  {
    name: 'get_frame',
    description: 'See the video: returns a picture of the composed frame at a time (default: playhead). Use it to check your edits look right.',
    inputSchema: obj({ time: num('Timeline time in seconds') }),
  },
  { name: 'undo', description: 'Undo the last edit.', inputSchema: obj({}) },
  { name: 'redo', description: 'Redo the last undone edit.', inputSchema: obj({}) },
  {
    name: 'export_video',
    description: 'Render the open project to a video file. Takes about as long as the video plays (real time). Returns the saved file path.',
    inputSchema: obj({
      path: str('Absolute output path (default: the user\'s Videos folder, named after the project)'),
      resolution: num('Shorter side in pixels: 720, 1080 (default) or 1440', { enum: [720, 1080, 1440] }),
      fps: num('Frames per second (default 30)', { enum: [24, 25, 30, 60] }),
      format: str('File format (default mp4). "audio" saves just the sound (.m4a or .webm)', { enum: ['mp4', 'webm', 'audio'] }),
      quality: str('Bitrate (default high)', { enum: ['good', 'high', 'best'] }),
    }),
  },
];

const INSTRUCTIONS = `Lumen is a desktop video editor. Call get_state first. Times are in seconds. ${TRACKS}. Clips on v1 are magnetic: they always sit back to back, so changing one clip's length shifts the ones after it. Positions x/y are fractions of the frame (0 = centre). Use get_frame to look at the result. Every edit can be undone with undo. If a property has keyframes, update_clip changes the keyframe at the playhead instead of the plain value.`;

function createMcpServer({ call, port = DEFAULT_PORT, version = '1.0.0', log = console }) {
  let server = null;

  async function handle(msg) {
    const { id, method, params } = msg || {};
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
    if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request');
    if (id === undefined) return null; // notification

    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return reply({
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'lumen', title: 'Lumen video editor', version },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const name = params?.name;
        if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
        try {
          const result = await call(name, params.arguments || {});
          if (result && result.__image) {
            return reply({ content: [{ type: 'image', data: result.__image, mimeType: result.mimeType || 'image/jpeg' }, { type: 'text', text: result.note || '' }] });
          }
          return reply({ content: [{ type: 'text', text: JSON.stringify(result ?? { ok: true }, null, 1) }] });
        } catch (err) {
          return reply({ content: [{ type: 'text', text: `Error: ${err.message || err}` }], isError: true });
        }
      }
      default:
        return fail(-32601, `Method not found: ${method}`);
    }
  }

  function onRequest(req, res) {
    // Block web pages from reaching the server (DNS-rebinding protection).
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
      res.writeHead(403).end('Forbidden origin');
      return;
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Lumen MCP server. Connect your AI app to /mcp');
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }

    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 5e6) req.destroy();
    });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        return;
      }
      const batch = Array.isArray(parsed);
      const out = (await Promise.all((batch ? parsed : [parsed]).map(handle))).filter(Boolean);
      if (!out.length) { res.writeHead(202).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(batch ? out : out[0]));
    });
  }

  return {
    port,
    get running() { return !!server; },
    start() {
      if (server) return Promise.resolve(true);
      return new Promise((resolve) => {
        const s = http.createServer(onRequest);
        s.on('error', (err) => {
          log.error(`Lumen MCP server could not start on port ${port}:`, err.message);
          server = null;
          resolve(false);
        });
        s.listen(port, '127.0.0.1', () => { server = s; resolve(true); });
      });
    },
    stop() {
      if (!server) return Promise.resolve();
      return new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); server = null; });
    },
  };
}

module.exports = { createMcpServer, TOOLS, DEFAULT_PORT };
