/**
 * Pure gating helpers to prevent first-render layout shifts and transient amber banner flashes
 * before Firebase Auth and initial workspace hydration have settled.
 */

export const INITIAL_HYDRATION_FAILSAFE_MS = 8000;

export interface InitialUiVisibilityInput {
  authReady: boolean;
  hasFirebaseUser: boolean;
  isLocalBannerDismissed: boolean;
  firestoreMode: 'healthy' | 'degraded' | string;
  unsavedOutputsCount: number;
  hasLoadedServerStatus: boolean;
  isGoogleSessionUrgent: boolean;
}

export interface InitialUiVisibilityState {
  /** Only show the amber "Chế độ cục bộ" bar after auth definitively confirms logged-out state */
  showLocalModeBanner: boolean;
  /** Only show Firestore degraded/unsaved recovery banner once auth & hydration settled */
  showFirestoreDegradedBanner: boolean;
  /** Render the main workspace views only after initial auth + workspace hydration completes */
  showWorkspaceContent: boolean;
  /** Render active channel name/platform in header only after workspace hydration completes */
  showHeaderChannelInfo: boolean;
  /** Render Gemini daily quota numbers only after auth & initial server status have settled */
  showHeaderQuotaBadge: boolean;
  /** Render urgent Google Drive session refresh CTA only after auth settles for signed-in users */
  showGoogleSessionUrgentButton: boolean;
}

export function resolveInitialUiVisibility(
  input: InitialUiVisibilityInput
): InitialUiVisibilityState {
  const ready = Boolean(input.authReady);
  return {
    showLocalModeBanner: ready && !input.hasFirebaseUser && !input.isLocalBannerDismissed,
    showFirestoreDegradedBanner:
      ready && (input.firestoreMode === 'degraded' || input.unsavedOutputsCount > 0),
    showWorkspaceContent: ready,
    showHeaderChannelInfo: ready,
    showHeaderQuotaBadge: ready,
    showGoogleSessionUrgentButton:
      ready && Boolean(input.hasFirebaseUser) && Boolean(input.isGoogleSessionUrgent)
  };
}
