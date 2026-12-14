export type MuseExportMode = 'single_shot' | 'agent_workflow';
export type MuseVoiceAccent = 'auto' | 'northern' | 'southern' | 'central';

export const MUSE_EXPORT_MODE_STORAGE_KEY = 'muse_export_mode';
export const MUSE_VOICE_ACCENT_STORAGE_KEY = 'muse_voice_accent';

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
6. **Video Binding, Audio, Accent & Tripod Lock (Phase 4):** Bind each clip ONLY to its exact latest locked Start Frame (never feed raw studio sheets into video gen). Lock one consistent Vietnamese regional accent & voice timbre per \`CHAR_xx\` across all clips; never hallucinate birdsong, rain sound, or background music indoors; never add unintended \`push-in\` or zoom on locked-tripod clips. If the shot has a designated speaker, animate lip-sync for that single speaker only (others keep mouths closed); if voiceover/silent, keep all mouths closed.

## PHASES
- **PHASE 1 — Base Ingredients:** Generate all \`PHẦN 1\` sheets (\`CHAR_xx_CD\`, \`CHAR_xx_CT\` @ 16:9) and \`PHẦN 2\` empty plates (\`LOC_xx\` @ Project AR). -> **GATE 1**
- **PHASE 2 — Baseline Start Frames + State Anchors:** Using locked Phase 1 Refs per \`Reference Mapping\`, generate \`COVER\` (if any), all default-state shots, and the *first* shot of any recurring visual change (tag it \`[STATE_ANCHOR]\`). -> **GATE 2**
- **PHASE 3 — State Continuity Shots (Auto-Skip if none):** Bind the locked \`[STATE_ANCHOR]\` + Phase 1 Refs to generate remaining shots inheriting that state. If no recurring state change exists, skip straight to Phase 4 upon Gate 2 approval. -> **GATE 3**
- **PHASE 4 — Video Clips (Skip \`COVER\`):** Run sequential batches (up to 5 clips/turn) pairing each locked Start Frame with its \`[MUSE AI VIDEO MOTION PROMPT]\`. -> **GATE 4 (per batch)**

## COMMANDS
- \`DUYỆT\` -> Lock current outputs (updating Registry) and start the next phase.
- \`TIẾP\` -> Lock current batch and run the next batch of the same phase.
- \`SỬA [ID]: [fix]\` -> Regenerate ONLY \`[ID]\` as next version (\`v2\`, \`v3\`...) using the same locked Refs, then STOP.
- \`BỎ QUA [ID]\` -> Mark \`[ID]\` skipped and proceed.

Begin now: output the compact **Manifest** and execute **PHASE 1 (Batch 1)** ONLY.

---
## INPUT DATA`;

export const UNIVERSAL_MUSE_WORKFLOW_V2_1 = UNIVERSAL_MUSE_WORKFLOW_V2;
