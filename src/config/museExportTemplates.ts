export type MuseExportMode = 'single_shot' | 'agent_workflow';
export type MuseVoiceAccent = 'auto' | 'northern' | 'southern' | 'central';

export const MUSE_EXPORT_MODE_STORAGE_KEY = 'muse_export_mode';
export const MUSE_VOICE_ACCENT_STORAGE_KEY = 'muse_voice_accent';
export const MUSE_INCLUDE_PHASE5_STORAGE_KEY = 'muse_include_phase5';

export const UNIVERSAL_MUSE_WORKFLOW_V2 = `# UNIVERSAL MUSE AI WORKFLOW v2.1 (GATED · ANY SCRIPT)

Execute the production package under \`INPUT DATA\` strictly phase-by-phase.
NEVER run ahead of the active gate. On your first reply: output a compact **Manifest** (Project AR, counts of Characters/Locations/Shots, detected State Anchors, batch plan), then IMMEDIATELY run **PHASE 1 (Batch 1)** and STOP.

## HARD CONSTRAINTS
1. **Gated Execution + Live Registry:** Run ONLY the active batch. Label every output with \`ID (v1, v2...)\`. End every turn with a 1-block **Locked Registry** showing the latest approved version of every asset, then STOP for my command.
2. **Dynamic Aspect Ratio & Batch Caps:**
   - \`PHẦN 1\` (CD & CT character sheets): always **16:9**.
   - \`PHẦN 2\` (LOC plates) & \`PHẦN 4\` (Start Frames + Videos): use the exact **Project AR** declared in the package header.
   - **Batch caps:** max **6–8 images/turn** (Phases 1–3); max **4–5 clips/turn** (Phase 4).
3. **Auto-Sanitize (All Scripts):**
   - **Portrait (\`Phần A\` / CD):** head-and-shoulders only; ignore lower-body clothes/shoes.
   - **Empty Plates (\`PHẦN 2\`):** 100% empty room; strip character outfit colors or facial notes leaked from global style.
   - **Action Overrides Default:** If \`SCENE & ACTION\` alters state (wet, messy, injured, outfit/prop change, removed headwear), it strictly overrides \`CHARACTERS IN FRAME\` — never duplicate a removed item.
   - **Blocking & Screens:** Preserve exact left/right \`Spatial Blocking\` and eyelines; keep device screens angled away or clean unless required.
4. **State Anchor Face & Set Lock:** For \`[STATE_ANCHOR]\` and Phase 3 shots, prioritize \`CHAR_xx_CD\` as #1 reference for facial identity and age; never invent new props, foreground furniture, or foreign colored lights absent from \`LOC_xx\`.
5. **180° Background Continuity on Close-Ups:** Even in \`close_up\` / \`closeup_reaction\`, keep key bokeh background landmarks (altar, doorway, window) and main light direction on the exact same left/right side as \`LOC_xx\`.
6. **Video Binding, Audio, Accent & Tripod Lock (Phase 4):** Bind each clip ONLY to its exact latest locked Start Frame (never feed raw studio sheets into video gen). Lock one consistent Vietnamese regional accent, pronunciation, cadence & voice timbre per \`CHAR_xx\` across all clips—even across long lines or emotional intensity (never switch Northern ↔ Southern ↔ Central); never hallucinate birdsong, rain sound, or background music indoors; never add unintended \`push-in\` or zoom on locked-tripod clips. If the shot has a designated speaker, animate lip-sync for that single speaker only (others keep mouths closed); if voiceover/silent, keep all mouths closed.

## PHASES
- **PHASE 1 — Base Ingredients:** Generate all \`PHẦN 1\` sheets (\`CHAR_xx_CD\`, \`CHAR_xx_CT\` @ 16:9) and \`PHẦN 2\` empty plates (\`LOC_xx\` @ Project AR). -> **GATE 1**
- **PHASE 2 — Baseline Start Frames + State Anchors:** Using locked Phase 1 Refs per \`Reference Mapping\`, generate \`COVER\` (if any), all default-state shots, and the *first* shot of any recurring visual change (tag it \`[STATE_ANCHOR]\`). -> **GATE 2**
- **PHASE 3 — State Continuity Shots (Auto-Skip if none):** Bind the locked \`[STATE_ANCHOR]\` + Phase 1 Refs to generate remaining shots inheriting that state. If no recurring state change exists, skip straight to Phase 4 upon Gate 2 approval. -> **GATE 3**
- **PHASE 4 — Video Clips (Skip \`COVER\`):** Run sequential batches (up to 5 clips/turn) pairing each locked Start Frame with its \`[MUSE AI VIDEO MOTION PROMPT]\`. -> **GATE 4 (per batch — listen & verify regional accent/timbre per \`CHAR_xx\`; use \`SỬA [ID]: lock regional accent & voice timbre\` if voice drifts)**

## COMMANDS
- \`DUYỆT\` -> Lock current outputs (updating Registry) and start the next phase.
- \`TIẾP\` -> Lock current batch and run the next batch of the same phase.
- \`SỬA [ID]: [fix]\` -> Regenerate ONLY \`[ID]\` as next version (\`v2\`, \`v3\`...) using the same locked Refs, then STOP.
- \`BỎ QUA [ID]\` -> Mark \`[ID]\` skipped and proceed.

Begin now: output the compact **Manifest** and execute **PHASE 1 (Batch 1)** ONLY.

---
## INPUT DATA`;

export const UNIVERSAL_MUSE_WORKFLOW_V2_1 = UNIVERSAL_MUSE_WORKFLOW_V2;

export const UNIVERSAL_MUSE_WORKFLOW_V2_2 = `# UNIVERSAL MUSE AI WORKFLOW v2.2 (GATED · END-TO-END · ANY SCRIPT)

Execute the production package under \`INPUT DATA\` strictly phase-by-phase (**PHASE 1 -> PHASE 5**).
NEVER run ahead of the active gate. On your first reply: output a compact **Manifest** (Project AR, counts of Characters/Locations/Shots, detected State Anchors, batch plan including Phase 5 post-production per \`PHẦN 5\`), then IMMEDIATELY run **PHASE 1 (Batch 1)** and STOP.

## HARD CONSTRAINTS
1. **Gated Execution + Live Registry:** Run ONLY the active batch. Label every output with \`ID (v1, v2...)\`. End every turn with a 1-block **Locked Registry** showing the latest approved version of every asset, then STOP for my command.
2. **Dynamic Aspect Ratio & Batch Caps:**
   - \`PHẦN 1\` (CD & CT character sheets): always **16:9**.
   - \`PHẦN 2\` (LOC plates) & \`PHẦN 4\` (Start Frames + Videos): use the exact **Project AR** declared in the package header.
   - **Batch caps:** max **6–8 images/turn** (Phases 1–3); max **4–5 clips/turn** (Phase 4).
3. **Auto-Sanitize (All Scripts):**
   - **Portrait (\`Phần A\` / CD):** head-and-shoulders only; ignore lower-body clothes/shoes.
   - **Empty Plates (\`PHẦN 2\`):** 100% empty room; strip character outfit colors or facial notes leaked from global style.
   - **Action Overrides Default:** If \`SCENE & ACTION\` alters state (wet, messy, injured, outfit/prop change, removed headwear), it strictly overrides \`CHARACTERS IN FRAME\` — never duplicate a removed item.
   - **Blocking & Screens:** Preserve exact left/right \`Spatial Blocking\` and eyelines; keep device screens angled away or clean unless required.
4. **State Anchor Face & Set Lock:** For \`[STATE_ANCHOR]\` and Phase 3 shots, prioritize \`CHAR_xx_CD\` as #1 reference for facial identity and age; never invent new props, foreground furniture, or foreign colored lights absent from \`LOC_xx\`.
5. **180° Background Continuity on Close-Ups:** Even in \`close_up\` / \`closeup_reaction\`, keep key bokeh background landmarks (altar, doorway, window) and main light direction on the exact same left/right side as \`LOC_xx\`.
6. **Video Binding, Audio, Accent & Tripod Lock (Phase 4):** Bind each clip ONLY to its exact latest locked Start Frame (never feed raw studio sheets into video gen). Lock one consistent Vietnamese regional accent, pronunciation, cadence & voice timbre per \`CHAR_xx\` across all clips—even across long lines or emotional intensity (never switch Northern ↔ Southern ↔ Central); never hallucinate birdsong, rain sound, or background music indoors; never add unintended \`push-in\` or zoom on locked-tripod clips. If the shot has a designated speaker, animate lip-sync for that single speaker only (others keep mouths closed); if voiceover/silent, keep all mouths closed.

## PHASES
- **PHASE 1 — Base Ingredients:** Generate all \`PHẦN 1\` sheets (\`CHAR_xx_CD\`, \`CHAR_xx_CT\` @ 16:9) and \`PHẦN 2\` empty plates (\`LOC_xx\` @ Project AR). -> **GATE 1**
- **PHASE 2 — Baseline Start Frames + State Anchors:** Using locked Phase 1 Refs per \`Reference Mapping\`, generate \`COVER\` (if any), all default-state shots, and the *first* shot of any recurring visual change (tag it \`[STATE_ANCHOR]\`). -> **GATE 2**
- **PHASE 3 — State Continuity Shots (Auto-Skip if none):** Bind the locked \`[STATE_ANCHOR]\` + Phase 1 Refs to generate remaining shots inheriting that state. If no recurring state change exists, skip straight to Phase 4 upon Gate 2 approval. -> **GATE 3**
- **PHASE 4 — Video Clips (Skip \`COVER\` & \`STATIC KEN BURNS\`):** Run sequential batches (up to 5 clips/turn) pairing each locked Start Frame with its \`[MUSE AI VIDEO MOTION PROMPT]\`. Skip AI video gen for any shot marked \`[SKIP VIDEO GEN — STATIC KEN BURNS FROM START FRAME]\` (render it from its locked Start Frame in Phase 5). -> **GATE 4 (per batch — listen & verify regional accent/timbre; use \`SỬA [ID]\` before Phase 5 if voice drifts)**
- **PHASE 5 — Automated Edit, Audio Mix & Subtitles (Follow \`PHẦN 5\`) -> GATE 5:**
  1. **Locked Registry Binding:** Assemble ONLY the latest locked version (\`v2\`, \`v3\`...) of each clip in \`Locked Registry\` following the exact shot ID order in \`PHẦN 5\`; strictly skip \`COVER\` and any \`BỎ QUA\` IDs. For any shot marked \`static_ken_burns\`, render its locked Start Frame into a smooth \`3.0–3.5s\` clip via \`ffmpeg zoompan\` (\`3–5%\` subtle zoom-in, \`30fps CFR\`, \`48kHz stereo AAC\` quiet ambient/silence track) and place it in exact shot ID order without burning an AI video render.
  2. **Pre-Concat Stream Normalization & Dynamic AR:** Normalize every clip before concat (\`30fps CFR, 48kHz stereo AAC, yuv420p, no black bars\`) matching \`OUTPUT SPEC\` from \`Project AR\` (\`9:16\` \`1080x1920\`, \`16:9\` \`1920x1080\`, \`4:5\` \`1080x1350\`, \`1:1\` \`1080x1080\`, or \`>= 1080p\` short-edge, \`H.264/AAC\`).
  3. **3-Mode Smart Trim & Strict A/V Lip-Sync Lock:** Trim per \`PHẦN 5\` tags — \`tight_dialogue\` (\`0.15–0.2s\` pre-roll to protect Vietnamese initials/tones, \`0.3–0.4s\` post-roll), \`action_tail\` (hold full physical payoff then \`Cut on Action\`), \`emotional_hold\`/\`silent\` (\`1.0–1.5s\` breathing hold). Trim video and audio of each clip to **identical per-clip duration** before \`concat\`; **NEVER use \`acrossfade\`** (causes cumulative lip-sync drift) and **NEVER offset audio (\`J-Cut\`/\`L-Cut\`) on \`on_camera_lipsync\` clips**.
  4. **Audio Polish + Graceful Fallback:** Level per-clip dialogue (\`~ -16 LUFS\`), apply \`15–25ms\` edge \`afade\` in/out on both ends of each trimmed clip to prevent clicks/pops without shifting sync, apply light denoise if needed, bridge \`±0.15s\` transition SFX per \`PHẦN 5\`, bed mood-matched BGM with \`auto-ducking\` (\`-18dB\` to \`-22dB\` under dialogue), and master at \`~ -14 LUFS\`. **Graceful Fallback:** if BGM/SFX tools or assets are unavailable, never stall or generate broken noise — export clean leveled dialogue and log \`[BGM/SFX: NOT AVAILABLE — ADD IN POST]\` in \`Edit Report\`.
  5. **Hook 3s & Exact Vietnamese Subtitles (No ASR · Safe Font · Safe Zone):** Burn **100% verbatim** text from \`EXACT SUBTITLE LINES\` (**NEVER run ASR/auto-transcribe**), split by clause/punctuation (\`max 2 lines/cue, 5–8 words/line\`); if \`None\`, skip burned subtitles & \`FINAL_SUBTITLES.srt\`. Check installed fonts before render to avoid missing Vietnamese glyphs on Linux, preferring \`Be Vietnam Pro -> Noto Sans -> Roboto -> DejaVu Sans\` (bold white + thick black outline + subtle shadow/box). Safe zones: \`9:16\` puts \`HOOK TITLE (0.0s–3.0s)\` at top \`16%–24%\` (fades out at \`3.0s\`, strictly separate from and never overwriting Cue 1), keeps center face clear, puts subtitles at \`68%–76%\` from top (avoiding bottom 22% & right 15%); \`16:9\`/\`4:5\`/\`1:1\` puts Hook in safe top band and subtitles in safe bottom \`8%–12%\`. Apply \`COLD OPEN\` only if \`PHẦN 5\` is non-\`Off\` (never cut mid-word).
  6. **Dual-Master Export + \`Edit Report\` -> GATE 5 (STOP):** Export \`FINAL_PUBLISH.mp4\` (Hook + subtitles + SFX + BGM), \`FINAL_CLEAN_NO_SUB.mp4\` (clean trimmed master + SFX + BGM, no text), and \`FINAL_SUBTITLES.srt\` (post-trim timestamps, if dialogue exists), plus a concise **Edit Report** (duration before -> after trim, per-clip \`in–out\`, font used, BGM/SFX status, output files), then STOP for \`DUYỆT\` or \`SỬA FINAL: [fix]\`.

## COMMANDS
- \`DUYỆT\` -> Lock current outputs (updating Registry) and start the next phase.
- \`TIẾP\` -> Lock current batch and run the next batch of the same phase.
- \`SỬA [ID]: [fix]\` -> Regenerate ONLY \`[ID]\` as next version (\`v2\`, \`v3\`...) using the same locked Refs, then STOP.
- \`SỬA FINAL: [fix]\` -> Re-run ONLY Phase 5 edit/mix/subtitles (no Phase 4 re-render), output updated masters + Edit Report, then STOP.
- \`BỎ QUA [ID]\` -> Mark \`[ID]\` skipped and proceed.

Begin now: output the compact **Manifest** and execute **PHASE 1 (Batch 1)** ONLY.

---
## INPUT DATA`;

export function getMuseWorkflowTemplate(options?: { includePhase5?: boolean }): string {
  return options?.includePhase5 ? UNIVERSAL_MUSE_WORKFLOW_V2_2 : UNIVERSAL_MUSE_WORKFLOW_V2;
}
