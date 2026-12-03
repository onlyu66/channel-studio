import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultCleanFrameState,
  isCleanFrameRealOutputUpgrade,
  loadChannelProductionPref,
  loadCleanFrameStudioState,
  loadMediaWorkspaceState,
  loadVideoContinuityState,
  loadVideoEditorState,
  saveChannelProductionPref,
  saveCleanFrameStudioState,
  saveMediaWorkspaceState,
  saveVideoContinuityState,
  saveVideoEditorState,
  StudioKeyValueStorage
} from './studioUiStateStore';

function createMemoryStorage(): StudioKeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    }
  };
}

test('CleanFrame Studio controls & checkboxes round-trip across reloads without leaking per-frame overrides to other items', () => {
  const storage = createMemoryStorage();
  const base = buildDefaultCleanFrameState(true);

  saveCleanFrameStudioState({
    channelId: 'ch_1',
    itemId: 'item_a',
    storage,
    state: {
      ...base,
      provider: 'free-horde',
      userPickedEngine: true,
      selectedImageModel: 'gemini-3-pro-image-preview',
      imageSize: '2K',
      aspectRatioOverride: '16:9',
      chainPreviousShot: true,
      motionAudioMode: 'external_dubbing',
      externalExportMode: 'midjourney_video',
      externalPromptFormat: 'midjourney',
      viewMode: 'audit',
      showJsonEditor: true,
      activeJsonTab: 'video',
      auditTargetProfile: 'external_midjourney',
      promptFilter: 'pass',
      disabledRefsByFrame: { 'scene-2': ['char_1_portrait'] },
      frameChainOverrides: { scene_2_image: false, scene_3_image: true },
      frameContinuityNotes: { scene_3_image: 'Same red mug on desk' },
      clipSpeechOverrides: {
        scene_1_image: {
          speechMode: 'off_camera_voiceover',
          speakerCode: 'CHAR_02',
          durationSec: 8,
          spokenLineVi: 'Câu thoại đã chỉnh sửa'
        }
      },
      expandedPromptFrames: { 'scene-1': true },
      promptOverrides: { 'scene-1::external_midjourney': 'custom edited prompt' },
      promptFixHistory: {
        'scene-1::external_midjourney': {
          originalPrompt: 'orig prompt',
          changesSummaryVi: ['Bỏ chữ tiếng Việt'],
          scoreBefore: 68
        }
      },
      visionFixPatchBySlotKey: { scene_1_image: 'Keep hair dark brown' },
      hasManualEdit: true,
      rawImageJson: '{"custom":1}',
      rawVideoJson: '{"custom":2}'
    }
  });

  // Reload same item: every button, checkbox, dropdown & override must restore identically
  const restoredA = loadCleanFrameStudioState({
    channelId: 'ch_1',
    itemId: 'item_a',
    allowGeminiImageApi: true,
    storage
  });

  assert.equal(restoredA.provider, 'free-horde');
  assert.equal(restoredA.userPickedEngine, true);
  assert.equal(restoredA.selectedImageModel, 'gemini-3-pro-image-preview');
  assert.equal(restoredA.imageSize, '2K');
  assert.equal(restoredA.aspectRatioOverride, '16:9');
  assert.equal(restoredA.chainPreviousShot, true);
  assert.equal(restoredA.motionAudioMode, 'external_dubbing');
  assert.equal(restoredA.externalExportMode, 'midjourney_video');
  assert.equal(restoredA.externalPromptFormat, 'midjourney');
  assert.equal(restoredA.viewMode, 'audit');
  assert.equal(restoredA.showJsonEditor, true);
  assert.equal(restoredA.activeJsonTab, 'video');
  assert.equal(restoredA.auditTargetProfile, 'external_midjourney');
  assert.equal(restoredA.promptFilter, 'pass');
  assert.deepEqual(restoredA.disabledRefsByFrame, { 'scene-2': ['char_1_portrait'] });
  assert.deepEqual(restoredA.frameChainOverrides, { scene_2_image: false, scene_3_image: true });
  assert.deepEqual(restoredA.frameContinuityNotes, { scene_3_image: 'Same red mug on desk' });
  assert.deepEqual(restoredA.clipSpeechOverrides.scene_1_image, {
    speechMode: 'off_camera_voiceover',
    speakerCode: 'CHAR_02',
    durationSec: 8,
    spokenLineVi: 'Câu thoại đã chỉnh sửa'
  });
  assert.deepEqual(restoredA.expandedPromptFrames, { 'scene-1': true });
  assert.equal(restoredA.promptOverrides['scene-1::external_midjourney'], 'custom edited prompt');
  assert.equal(restoredA.hasManualEdit, true);
  assert.equal(restoredA.rawImageJson, '{"custom":1}');

  // New item in same channel inherits channel toolbar defaults, NOT item_a's per-frame overrides
  const freshB = loadCleanFrameStudioState({
    channelId: 'ch_1',
    itemId: 'item_b',
    allowGeminiImageApi: true,
    storage
  });
  assert.equal(freshB.provider, 'free-horde');
  assert.equal(freshB.imageSize, '2K');
  assert.equal(freshB.chainPreviousShot, true);
  assert.equal(freshB.motionAudioMode, 'external_dubbing');
  assert.equal(freshB.viewMode, 'storyboard');
  assert.deepEqual(freshB.frameChainOverrides, {});
  assert.deepEqual(freshB.clipSpeechOverrides, {});
  assert.deepEqual(freshB.disabledRefsByFrame, {});
});

test('Corrupted or invalid localStorage values safely fall back to defaults', () => {
  const storage = createMemoryStorage();
  storage.setItem('channel_studio_cleanframe_ui_state_v1', '{invalid-json');

  const fallback = loadCleanFrameStudioState({
    channelId: 'ch_bad',
    itemId: 'item_bad',
    allowGeminiImageApi: false,
    storage
  });
  assert.equal(fallback.provider, 'free-horde');
  assert.equal(fallback.imageSize, '1K');
  assert.equal(fallback.viewMode, 'storyboard');
  assert.equal(fallback.chainPreviousShot, false);

  // Invalid enum values inside valid JSON
  storage.setItem(
    'channel_studio_cleanframe_ui_state_v1',
    JSON.stringify({
      'ch_bad::item_bad': {
        provider: 'unknown-engine',
        userPickedEngine: true,
        imageSize: '99K',
        aspectRatioOverride: '99:1',
        motionAudioMode: 'invalid',
        viewMode: 'broken',
        promptFilter: 'broken'
      }
    })
  );
  const sanitized = loadCleanFrameStudioState({
    channelId: 'ch_bad',
    itemId: 'item_bad',
    allowGeminiImageApi: true,
    storage
  });
  assert.equal(sanitized.provider, 'gemini');
  assert.equal(sanitized.imageSize, '1K');
  assert.equal(sanitized.aspectRatioOverride, 'auto');
  assert.equal(sanitized.motionAudioMode, 'veo3_native_lipsync');
  assert.equal(sanitized.viewMode, 'storyboard');
  assert.equal(sanitized.promptFilter, 'all');
});

test('isCleanFrameRealOutputUpgrade ignores initial async none -> loaded hydration', () => {
  assert.equal(isCleanFrameRealOutputUpgrade('none:0:', 'out_1:1:2026-01-01'), false);
  assert.equal(isCleanFrameRealOutputUpgrade('out_1:1:2026-01-01', 'none:0:'), false);
  assert.equal(isCleanFrameRealOutputUpgrade('out_1:1:2026-01-01', 'out_1:1:2026-01-01'), false);
  assert.equal(isCleanFrameRealOutputUpgrade('out_1:1:2026-01-01', 'out_1:2:2026-01-02'), true);
  assert.equal(isCleanFrameRealOutputUpgrade('out_1:1:2026-01-01', 'out_2:1:2026-01-02'), true);
});

test('MediaWorkspace, ChannelProductionPref, VideoContinuity, and VideoEditor states persist across reloads', () => {
  const storage = createMemoryStorage();

  saveMediaWorkspaceState({
    channelId: 'ch_2',
    itemId: 'item_2',
    storage,
    state: {
      activeSubTabByAgent: {
        image_gen: 'cleanframe_studio',
        video_gen: 'phonic_studio'
      },
      showDriveDetails: true,
      isAdvancedSettingsOpen: true,
      selectedSlotKey: 'scene_2_image',
      fitMode: 'center_crop',
      textPosition: 'bottom_safe',
      showSafeZoneGuide: false,
      overlayTextBySlot: { scene_2_image: 'Tiêu đề tùy chỉnh' },
      autoDuckingGain: 0.32,
      selectedTimelineScene: 3
    }
  });

  const mediaRestored = loadMediaWorkspaceState({
    channelId: 'ch_2',
    itemId: 'item_2',
    storage
  });
  assert.equal(mediaRestored.activeSubTabByAgent.image_gen, 'cleanframe_studio');
  assert.equal(mediaRestored.activeSubTabByAgent.video_gen, 'phonic_studio');
  assert.equal(mediaRestored.showDriveDetails, true);
  assert.equal(mediaRestored.isAdvancedSettingsOpen, true);
  assert.equal(mediaRestored.selectedSlotKey, 'scene_2_image');
  assert.equal(mediaRestored.fitMode, 'center_crop');
  assert.equal(mediaRestored.textPosition, 'bottom_safe');
  assert.equal(mediaRestored.showSafeZoneGuide, false);
  assert.equal(mediaRestored.overlayTextBySlot.scene_2_image, 'Tiêu đề tùy chỉnh');
  assert.equal(mediaRestored.autoDuckingGain, 0.32);
  assert.equal(mediaRestored.selectedTimelineScene, 3);

  saveChannelProductionPref({
    channelId: 'ch_2',
    productionMode: 'hybrid_no_video_api',
    monthlyCapUsd: 25,
    storage
  });
  const prodPref = loadChannelProductionPref('ch_2', storage);
  assert.equal(prodPref?.productionMode, 'hybrid_no_video_api');
  assert.equal(prodPref?.monthlyCapUsd, 25);

  saveVideoContinuityState({
    channelId: 'ch_2',
    itemId: 'item_2',
    storage,
    state: {
      startFrameDisabledMap: { 'scene-1': true },
      endFrameSlotMap: { 'scene-1': 'scene_2_image' },
      selectedCharIdsByShot: { 'scene-1': ['char_1', 'char_2'] },
      chainEnabledMap: { 'scene-2': true },
      expandedPromptShotId: 'scene-1'
    }
  });
  const contRestored = loadVideoContinuityState({
    channelId: 'ch_2',
    itemId: 'item_2',
    storage
  });
  assert.deepEqual(contRestored.startFrameDisabledMap, { 'scene-1': true });
  assert.deepEqual(contRestored.endFrameSlotMap, { 'scene-1': 'scene_2_image' });
  assert.deepEqual(contRestored.selectedCharIdsByShot, { 'scene-1': ['char_1', 'char_2'] });
  assert.deepEqual(contRestored.chainEnabledMap, { 'scene-2': true });
  assert.equal(contRestored.expandedPromptShotId, 'scene-1');

  saveVideoEditorState({
    channelId: 'ch_2',
    itemId: 'item_2',
    storage,
    state: {
      cutOverrides: { 2: { cameraEffect: 'zoom_in', transitionIn: 'crossfade' } },
      selectedScene: 2,
      showSafeZone: false,
      silenceMaxPauseMs: 180,
      silenceThresholdDb: -42,
      shortClipMode: 'freeze_last_frame'
    }
  });
  const edRestored = loadVideoEditorState({
    channelId: 'ch_2',
    itemId: 'item_2',
    defaultScene: 1,
    defaultSilenceMaxPauseMs: 220,
    storage
  });
  assert.deepEqual(edRestored.cutOverrides[2], {
    cameraEffect: 'zoom_in',
    transitionIn: 'crossfade'
  });
  assert.equal(edRestored.selectedScene, 2);
  assert.equal(edRestored.showSafeZone, false);
  assert.equal(edRestored.silenceMaxPauseMs, 180);
  assert.equal(edRestored.silenceThresholdDb, -42);
  assert.equal(edRestored.shortClipMode, 'freeze_last_frame');
});
