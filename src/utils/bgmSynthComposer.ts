import { BgmScriptPayload } from './phonicStudioEngine';

export type BgmGrooveStyle =
  | 'lofi-corporate'
  | 'driving-synth'
  | 'ambient-pad'
  | 'trap-modern'
  | 'house-upbeat'
  | 'cinematic-epic'
  | 'acoustic-folk'
  | 'funk-pop';

export type BgmGrooveSelection = 'auto' | BgmGrooveStyle;

export interface BgmGrooveOption {
  id: BgmGrooveSelection;
  label: string;
  shortDesc: string;
}

export const BGM_GROOVE_OPTIONS: BgmGrooveOption[] = [
  { id: 'auto', label: 'Tự động theo prompt', shortDesc: 'Tự nhận diện thể loại & cảm xúc từ prompt' },
  { id: 'lofi-corporate', label: 'Lo-Fi Chill / Tập trung', shortDesc: 'Rhodes ấm, trống swung nhẹ, hợp video chia sẻ' },
  { id: 'house-upbeat', label: 'House / Vlog Sôi động', shortDesc: 'Kick 4/4 bắt tai, bass nảy, hợp Vlog & Shorts' },
  { id: 'trap-modern', label: 'Modern Trap / 808', shortDesc: 'Sub 808 trầm, hi-hat roll hiện đại, kịch tính' },
  { id: 'driving-synth', label: 'Synthwave / Công nghệ', shortDesc: 'Arp synth điện tử, nhịp nhanh cho nội dung Tech' },
  { id: 'funk-pop', label: 'Funk / Pop Tươi vui', shortDesc: 'Bass funky, hợp âm vui tươi cho giải trí & review' },
  { id: 'acoustic-folk', label: 'Acoustic / Mộc ấm áp', shortDesc: 'Gảy dây ấm, nhịp shaker nhẹ cho storytelling' },
  { id: 'cinematic-epic', label: 'Cinematic / Kể chuyện', shortDesc: 'String pad rộng, trống trầm hùng tráng & cảm xúc' },
  { id: 'ambient-pad', label: 'Ambient / Thư giãn sâu', shortDesc: 'Không trống gắt, hợp âm pad & phím mềm mượt' }
];

export interface BgmSynthProfile {
  groove: BgmGrooveStyle;
  label: string;
  filterCutoffHz: number;
  swingRatio: number;
}

export interface DrumPattern16 {
  name: string;
  kick: number[]; // length 16, velocity 0..1
  snare: number[]; // length 16, velocity 0..1
  hat: number[]; // length 16, velocity 0..1 (>0.75 = open hat)
  perc: number[]; // length 16, velocity 0..1 (rimshot / clap / tom / shaker)
  hatRollSteps?: number[]; // optional 32nd-note hi-hat roll trigger steps
}

export interface ChordProgressionDef {
  name: string;
  /** Scale degrees (0-based in 7-note diatonic scale) for 4 bars */
  degrees: [number, number, number, number];
  /** Optional chord quality tint */
  addSeventh: boolean;
}

export interface ComposedBarPlan {
  barIndex: number;
  section: 'intro' | 'groove' | 'hook' | 'outro';
  chordMidis: number[];
  bassMidi: number;
  hasFill: boolean;
}

export interface BgmArrangementPlan {
  groove: BgmGrooveStyle;
  styleLabel: string;
  keyName: string;
  mode: 'major' | 'minor';
  progressionName: string;
  drumPatternName: string;
  variationNumber: number;
  seed: number;
  bpm: number;
  filterCutoffHz: number;
  swingRatio: number;
  drumPattern: DrumPattern16;
  bassSteps: number[]; // 16-step pattern: -1 = rest, 0 = root, 4 = fifth, 7 = octave, etc. (semitone offset from bassMidi)
  melodySteps: Array<{ step: number; midi: number; durationSteps: number; velocity: number }>;
  arpSteps: Array<{ step: number; chordToneIdx: number; octaveShift: number; velocity: number }>;
  bars: ComposedBarPlan[];
  signatureSummary: string;
}

const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];
const MAJOR_PENTATONIC = [0, 2, 4, 7, 9];
const MINOR_PENTATONIC = [0, 3, 5, 7, 10];

const MAJOR_PROGRESSIONS: ChordProgressionDef[] = [
  { name: 'I–V–vi–IV', degrees: [0, 4, 5, 3], addSeventh: true },
  { name: 'IV–V–iii–vi', degrees: [3, 4, 2, 5], addSeventh: true },
  { name: 'I–vi–ii–V', degrees: [0, 5, 1, 4], addSeventh: true },
  { name: 'I–IV–vi–V', degrees: [0, 3, 5, 4], addSeventh: false },
  { name: 'ii–V–I–vi', degrees: [1, 4, 0, 5], addSeventh: true },
  { name: 'IV–I–V–vi', degrees: [3, 0, 4, 5], addSeventh: false }
];

const MINOR_PROGRESSIONS: ChordProgressionDef[] = [
  { name: 'i–VI–III–VII', degrees: [0, 5, 2, 6], addSeventh: true },
  { name: 'i–iv–VII–III', degrees: [0, 3, 6, 2], addSeventh: true },
  { name: 'i–VII–VI–VII', degrees: [0, 6, 5, 6], addSeventh: false },
  { name: 'i–v–VI–IV', degrees: [0, 4, 5, 3], addSeventh: true },
  { name: 'i–III–VII–iv', degrees: [0, 2, 6, 3], addSeventh: true },
  { name: 'i–VI–iv–v', degrees: [0, 5, 3, 4], addSeventh: false }
];

const DRUM_BANKS: Record<BgmGrooveStyle, DrumPattern16[]> = {
  'lofi-corporate': [
    {
      name: 'Boom-Bap Chill',
      kick:  [0.9, 0, 0, 0, 0, 0, 0, 0.55, 0, 0, 0.78, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0, 0, 0, 0.76, 0, 0, 0.22],
      hat:   [0.42, 0, 0.28, 0, 0.45, 0, 0.3, 0.18, 0.42, 0, 0.28, 0, 0.48, 0, 0.32, 0],
      perc:  [0, 0, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0.28, 0]
    },
    {
      name: 'Dusty Pocket',
      kick:  [0.88, 0, 0, 0.45, 0, 0, 0, 0, 0.72, 0, 0, 0.5, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0.68, 0, 0, 0.2, 0, 0, 0, 0, 0.74, 0, 0, 0],
      hat:   [0.36, 0.16, 0.32, 0, 0.4, 0, 0.3, 0.2, 0.36, 0.15, 0.32, 0, 0.42, 0, 0.35, 0.18],
      perc:  [0, 0, 0.22, 0, 0, 0, 0, 0, 0, 0, 0.22, 0, 0, 0, 0, 0.26]
    },
    {
      name: 'Soft Study Swing',
      kick:  [0.82, 0, 0, 0, 0, 0, 0.6, 0, 0, 0.5, 0, 0, 0, 0, 0.42, 0],
      snare: [0, 0, 0, 0, 0.65, 0, 0, 0, 0, 0, 0, 0, 0.68, 0, 0, 0],
      hat:   [0.35, 0, 0.26, 0.16, 0.38, 0, 0.26, 0, 0.35, 0, 0.28, 0.16, 0.4, 0, 0.28, 0],
      perc:  [0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0.3, 0, 0.24, 0]
    }
  ],
  'house-upbeat': [
    {
      name: 'Four-on-the-Floor Classic',
      kick:  [0.95, 0, 0, 0, 0.92, 0, 0, 0, 0.95, 0, 0, 0, 0.92, 0, 0, 0],
      snare: [0, 0, 0, 0, 0.78, 0, 0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0],
      hat:   [0.25, 0, 0.85, 0, 0.25, 0, 0.85, 0, 0.25, 0, 0.85, 0, 0.25, 0, 0.85, 0.28],
      perc:  [0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0.25, 0, 0, 0.32, 0]
    },
    {
      name: 'Tropical Bounce',
      kick:  [0.92, 0, 0, 0, 0.88, 0, 0, 0, 0.92, 0, 0, 0, 0.88, 0, 0.45, 0],
      snare: [0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0, 0, 0, 0.75, 0, 0, 0],
      hat:   [0.32, 0.18, 0.8, 0.18, 0.32, 0.18, 0.8, 0.18, 0.32, 0.18, 0.8, 0.18, 0.32, 0.18, 0.82, 0.22],
      perc:  [0, 0, 0, 0.42, 0, 0, 0.38, 0, 0, 0, 0, 0.42, 0, 0.3, 0, 0]
    },
    {
      name: 'Deep Tech Groove',
      kick:  [0.96, 0, 0, 0, 0.9, 0, 0, 0, 0.96, 0, 0, 0, 0.9, 0, 0, 0.35],
      snare: [0, 0, 0, 0, 0.65, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0],
      hat:   [0.22, 0.2, 0.84, 0.22, 0.22, 0.2, 0.84, 0.22, 0.22, 0.2, 0.84, 0.22, 0.22, 0.2, 0.84, 0.3],
      perc:  [0, 0, 0.28, 0, 0, 0, 0, 0.34, 0, 0, 0.28, 0, 0, 0, 0.36, 0]
    }
  ],
  'trap-modern': [
    {
      name: '808 Half-Time Bounce',
      kick:  [0.98, 0, 0, 0, 0, 0, 0.72, 0, 0, 0, 0.84, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0.88, 0, 0, 0, 0, 0, 0, 0],
      hat:   [0.42, 0.35, 0.4, 0.32, 0.45, 0.35, 0.42, 0.3, 0.44, 0.35, 0.4, 0.34, 0.46, 0.35, 0.42, 0.38],
      perc:  [0, 0, 0, 0.32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.35, 0, 0.25],
      hatRollSteps: [6, 14, 15]
    },
    {
      name: 'Dark Viral Drill',
      kick:  [0.95, 0, 0, 0.68, 0, 0, 0, 0, 0, 0, 0.82, 0, 0, 0.58, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0.86, 0, 0, 0, 0, 0, 0.45, 0],
      hat:   [0.45, 0, 0.34, 0.4, 0, 0.34, 0.46, 0, 0.42, 0, 0.36, 0.42, 0, 0.36, 0.48, 0.38],
      perc:  [0, 0, 0, 0, 0, 0.34, 0, 0, 0, 0, 0, 0.36, 0, 0, 0, 0],
      hatRollSteps: [3, 11, 15]
    },
    {
      name: 'Melodic Trap Pulse',
      kick:  [0.94, 0, 0, 0, 0, 0, 0, 0.72, 0, 0, 0.78, 0, 0, 0, 0.6, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0.84, 0, 0, 0, 0, 0, 0, 0.24],
      hat:   [0.4, 0.28, 0.4, 0.28, 0.44, 0.28, 0.82, 0.25, 0.4, 0.28, 0.4, 0.28, 0.44, 0.3, 0.44, 0.32],
      perc:  [0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0.3, 0, 0, 0],
      hatRollSteps: [7, 13]
    }
  ],
  'driving-synth': [
    {
      name: 'Outrun 80s Drive',
      kick:  [0.95, 0, 0, 0, 0, 0, 0.65, 0, 0.88, 0, 0, 0, 0, 0, 0.55, 0],
      snare: [0, 0, 0, 0, 0.88, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0, 0],
      hat:   [0.45, 0.25, 0.42, 0.25, 0.45, 0.25, 0.82, 0.25, 0.45, 0.25, 0.42, 0.25, 0.45, 0.25, 0.82, 0.28],
      perc:  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.42, 0.48]
    },
    {
      name: 'Cyberpunk Pulse',
      kick:  [0.95, 0, 0, 0.62, 0, 0, 0, 0, 0.9, 0, 0.58, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0.84, 0, 0, 0, 0, 0, 0, 0, 0.86, 0, 0, 0.3],
      hat:   [0.38, 0.3, 0.44, 0.3, 0.38, 0.3, 0.44, 0.3, 0.38, 0.3, 0.44, 0.3, 0.38, 0.3, 0.8, 0.34],
      perc:  [0, 0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0.3, 0, 0, 0.35, 0, 0]
    },
    {
      name: 'Electro Motorik',
      kick:  [0.92, 0, 0, 0, 0.82, 0, 0, 0, 0.92, 0, 0, 0, 0.82, 0, 0.48, 0],
      snare: [0, 0, 0, 0, 0.82, 0, 0, 0, 0, 0, 0, 0, 0.84, 0, 0, 0],
      hat:   [0.42, 0, 0.42, 0, 0.42, 0, 0.42, 0.22, 0.42, 0, 0.42, 0, 0.42, 0, 0.82, 0.24],
      perc:  [0, 0, 0, 0.28, 0, 0, 0, 0.28, 0, 0, 0, 0.28, 0, 0, 0, 0.34]
    }
  ],
  'funk-pop': [
    {
      name: 'Funky Pocket',
      kick:  [0.92, 0, 0, 0.55, 0, 0, 0, 0.65, 0, 0, 0.8, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0.84, 0, 0, 0.22, 0, 0.2, 0, 0, 0.86, 0, 0, 0.24],
      hat:   [0.48, 0.25, 0.44, 0.25, 0.48, 0.25, 0.8, 0.22, 0.48, 0.25, 0.44, 0.25, 0.48, 0.25, 0.8, 0.28],
      perc:  [0, 0, 0, 0, 0.45, 0, 0, 0, 0, 0, 0, 0, 0.45, 0, 0.3, 0]
    },
    {
      name: 'Nu-Disco Groove',
      kick:  [0.94, 0, 0, 0, 0.86, 0, 0, 0, 0.94, 0, 0, 0.52, 0.86, 0, 0, 0],
      snare: [0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.82, 0, 0, 0],
      hat:   [0.42, 0.22, 0.84, 0.22, 0.42, 0.22, 0.84, 0.22, 0.42, 0.22, 0.84, 0.22, 0.42, 0.22, 0.86, 0.26],
      perc:  [0, 0, 0, 0.35, 0, 0, 0.35, 0, 0, 0, 0, 0.35, 0, 0, 0.35, 0]
    },
    {
      name: 'Upbeat Pop Clap',
      kick:  [0.92, 0, 0, 0, 0, 0, 0.72, 0, 0.82, 0, 0, 0, 0, 0, 0.62, 0],
      snare: [0, 0, 0, 0, 0.82, 0, 0, 0, 0, 0, 0, 0, 0.85, 0, 0, 0],
      hat:   [0.4, 0, 0.36, 0.2, 0.42, 0, 0.36, 0.2, 0.4, 0, 0.36, 0.2, 0.44, 0, 0.78, 0.22],
      perc:  [0, 0, 0, 0, 0.52, 0, 0, 0, 0, 0, 0, 0, 0.52, 0, 0, 0.3]
    }
  ],
  'acoustic-folk': [
    {
      name: 'Warm Acoustic Strummer',
      kick:  [0.72, 0, 0, 0, 0, 0, 0.5, 0, 0.68, 0, 0, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      hat:   [0.24, 0.14, 0.2, 0.14, 0.28, 0.14, 0.2, 0.14, 0.24, 0.14, 0.2, 0.14, 0.28, 0.14, 0.22, 0.14],
      perc:  [0, 0, 0, 0, 0.48, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0.22, 0]
    },
    {
      name: 'Podcast Rim Groove',
      kick:  [0.68, 0, 0, 0, 0, 0, 0, 0, 0.62, 0, 0.42, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      hat:   [0.22, 0, 0.18, 0, 0.26, 0, 0.18, 0.12, 0.22, 0, 0.18, 0, 0.26, 0, 0.2, 0],
      perc:  [0, 0, 0, 0, 0.42, 0, 0, 0.2, 0, 0, 0, 0, 0.45, 0, 0, 0]
    }
  ],
  'cinematic-epic': [
    {
      name: 'Trailer Pulse',
      kick:  [0.98, 0, 0, 0, 0, 0, 0.65, 0, 0.85, 0, 0, 0, 0, 0, 0.58, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.72, 0, 0, 0],
      hat:   [0.2, 0.12, 0.2, 0.12, 0.24, 0.12, 0.2, 0.12, 0.24, 0.12, 0.2, 0.12, 0.28, 0.14, 0.24, 0.14],
      perc:  [0.5, 0, 0, 0.4, 0, 0, 0.45, 0, 0, 0, 0.42, 0, 0.55, 0, 0.4, 0.48]
    },
    {
      name: 'Storytelling Swell',
      kick:  [0.86, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.52, 0, 0, 0],
      hat:   [0.16, 0, 0.16, 0, 0.18, 0, 0.16, 0, 0.16, 0, 0.16, 0, 0.2, 0, 0.18, 0],
      perc:  [0, 0, 0, 0, 0.36, 0, 0, 0, 0, 0, 0, 0, 0.42, 0, 0.28, 0]
    }
  ],
  'ambient-pad': [
    {
      name: 'Floating Breath (No Drums)',
      kick:  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      hat:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      perc:  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    },
    {
      name: 'Soft Pulse Shimmer',
      kick:  [0.32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      hat:   [0, 0, 0, 0, 0.1, 0, 0, 0, 0, 0, 0, 0, 0.1, 0, 0, 0],
      perc:  [0, 0, 0, 0, 0, 0, 0, 0, 0.18, 0, 0, 0, 0, 0, 0, 0]
    }
  ]
};

const GROOVE_META: Record<BgmGrooveStyle, { label: string; filterCutoffHz: number; swingRatio: number }> = {
  'lofi-corporate': { label: 'Lo-Fi Productivity Beat', filterCutoffHz: 2500, swingRatio: 0.08 },
  'driving-synth': { label: 'Upbeat Driving Synth', filterCutoffHz: 3900, swingRatio: 0.02 },
  'ambient-pad': { label: 'Ambient Warm Synth', filterCutoffHz: 1850, swingRatio: 0.02 },
  'trap-modern': { label: 'Modern Trap / 808 Beat', filterCutoffHz: 3400, swingRatio: 0.04 },
  'house-upbeat': { label: 'House / Vlog Energy', filterCutoffHz: 4200, swingRatio: 0.03 },
  'cinematic-epic': { label: 'Cinematic Storytelling', filterCutoffHz: 3100, swingRatio: 0.01 },
  'acoustic-folk': { label: 'Acoustic Warm Folk', filterCutoffHz: 2900, swingRatio: 0.05 },
  'funk-pop': { label: 'Funk / Pop Upbeat', filterCutoffHz: 4000, swingRatio: 0.07 }
};

/** Deterministic FNV-1a 32-bit string hash */
export function hashString32(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic Mulberry32 PRNG */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Nhận diện phong cách beat từ prompt + mood + BPM (hoặc giữ nguyên phong cách người dùng chọn).
 */
export function deriveBgmSynthProfileFromPayload(
  payload: BgmScriptPayload,
  overrideGroove: BgmGrooveSelection = 'auto'
): BgmSynthProfile {
  if (overrideGroove !== 'auto' && GROOVE_META[overrideGroove]) {
    const meta = GROOVE_META[overrideGroove];
    return {
      groove: overrideGroove,
      label: meta.label,
      filterCutoffHz: meta.filterCutoffHz,
      swingRatio: meta.swingRatio
    };
  }

  const lower = `${payload.lyria_prompt_en || ''} ${payload.mood || ''}`.toLowerCase();

  let groove: BgmGrooveStyle;
  if (
    /\b(ambient|meditation|spa|drone|sleep|calm|chill)\b|thư giãn|thiền|yên bình|nhẹ tênh/i.test(lower) ||
    (payload.bpm < 85 && !/\b(trap|hip hop|lo-fi|lofi|boom bap|cinematic|epic)\b/i.test(lower))
  ) {
    groove = 'ambient-pad';
  } else if (/\b(lo-fi|lofi|hip hop|hiphop|boom bap|corporate|study|coffee|jazzhop)\b/i.test(lower)) {
    groove = 'lofi-corporate';
  } else if (/\b(trap|808|drill|phonk|rap|hip-hop beat|hype)\b|kịch tính|gắt|căng thẳng/i.test(lower)) {
    groove = 'trap-modern';
  } else if (/\b(house|edm|dance|club|tropical|deep house|future bass|vlog)\b|sôi động|bùng nổ/i.test(lower)) {
    groove = 'house-upbeat';
  } else if (/\b(cinematic|epic|orchestral|trailer|dramatic|strings|emotional|hans zimmer|story)\b|hùng tráng|cảm xúc|kể chuyện|bi tráng/i.test(lower)) {
    groove = 'cinematic-epic';
  } else if (/\b(acoustic|guitar|folk|indie|ukulele|unplugged|podcast)\b|mộc|ấm áp|gần gũi/i.test(lower)) {
    groove = 'acoustic-folk';
  } else if (/\b(funk|funky|disco|pop|groovy|playful|cheerful|happy)\b|vui tươi|tươi vui|hài hước|nhí nhảnh/i.test(lower)) {
    groove = 'funk-pop';
  } else {
    groove = 'driving-synth';
  }

  const meta = GROOVE_META[groove];
  return {
    groove,
    label: meta.label,
    filterCutoffHz: meta.filterCutoffHz,
    swingRatio: meta.swingRatio
  };
}

export function foldMidiIntoRange(
  midi: number,
  minMidi = 52,
  maxMidi = 74,
  fallbackMidi = 60
): number {
  if (!Number.isFinite(midi)) return fallbackMidi;
  const low = Number.isFinite(minMidi) ? minMidi : 52;
  const high = Number.isFinite(maxMidi) && maxMidi >= low ? maxMidi : Math.max(low, 74);
  if (midi >= low && midi <= high) return midi;
  if (midi > high) {
    const octavesDown = Math.ceil((midi - high) / 12);
    return midi - octavesDown * 12;
  }
  const octavesUp = Math.ceil((low - midi) / 12);
  return midi + octavesUp * 12;
}

function buildDiatonicChordMidis(
  rootMidi: number,
  scale: number[],
  degree: number,
  addSeventh: boolean
): number[] {
  const safeRoot = Number.isFinite(rootMidi) ? rootMidi : 60;
  const safeDegree = Number.isFinite(degree) ? Math.trunc(degree) : 0;
  const safeScale = Array.isArray(scale) && scale.length >= 7 ? scale : [0, 2, 4, 5, 7, 9, 11];
  const pickNote = (scaleOffset: number) => {
    const idx = safeDegree + scaleOffset;
    const oct = Math.floor(idx / 7);
    const deg = ((idx % 7) + 7) % 7;
    const step = Number.isFinite(safeScale[deg]) ? safeScale[deg] : 0;
    return safeRoot + oct * 12 + step;
  };
  const notes = [pickNote(0), pickNote(2), pickNote(4)];
  if (addSeventh) notes.push(pickNote(6));
  // Voice-leading normalization around middle register (MIDI 52..74)
  return notes.map((n) => foldMidiIntoRange(n, 52, 74, 60));
}

function buildBassPatternForGroove(groove: BgmGrooveStyle, rng: () => number): number[] {
  const variants: Record<BgmGrooveStyle, number[][]> = {
    'lofi-corporate': [
      [0, -1, -1, -1, -1, -1, 0, -1, -1, -1, 7, -1, -1, -1, 5, -1],
      [0, -1, -1, 0, -1, -1, -1, -1, 7, -1, -1, 5, -1, -1, -1, -1],
      [0, -1, -1, -1, -1, -1, 7, -1, 0, -1, -1, -1, 5, -1, 7, -1]
    ],
    'house-upbeat': [
      [0, -1, 12, -1, 0, -1, 12, 7, 0, -1, 12, -1, 0, 7, 12, -1],
      [0, -1, -1, 0, -1, -1, 12, -1, 0, -1, 7, -1, 0, -1, 12, 7],
      [-1, -1, 0, -1, -1, -1, 0, -1, -1, -1, 0, -1, -1, 7, 0, -1]
    ],
    'trap-modern': [
      [0, -1, -1, -1, -1, -1, 0, -1, -1, -1, 12, -1, -1, -1, 7, -1],
      [0, -1, -1, 0, -1, -1, -1, -1, -1, -1, 0, -1, -1, 7, -1, -1],
      [0, -1, -1, -1, -1, -1, -1, 0, -1, -1, 0, -1, -1, -1, 12, -1]
    ],
    'driving-synth': [
      [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 7, 12, 7],
      [0, -1, 0, 12, 0, -1, 0, 7, 0, -1, 0, 12, 0, 7, 5, 7],
      [0, 0, 0, 0, 12, 0, 0, 7, 0, 0, 0, 0, 12, 7, 5, 0]
    ],
    'funk-pop': [
      [0, -1, -1, 0, -1, 12, -1, 7, -1, -1, 0, -1, 5, -1, 7, 12],
      [0, -1, 12, -1, -1, 0, 7, -1, 0, -1, 12, -1, -1, 7, 10, 12],
      [0, -1, -1, 7, 0, -1, 12, -1, -1, 0, -1, 5, 7, -1, 12, -1]
    ],
    'acoustic-folk': [
      [0, -1, -1, -1, -1, -1, -1, -1, 7, -1, -1, -1, -1, -1, -1, -1],
      [0, -1, -1, -1, -1, -1, 7, -1, 0, -1, -1, -1, 5, -1, -1, -1]
    ],
    'cinematic-epic': [
      [0, -1, -1, -1, -1, -1, -1, -1, 0, -1, -1, -1, 7, -1, -1, -1],
      [0, -1, -1, -1, 0, -1, -1, -1, 0, -1, -1, -1, 0, -1, 7, -1]
    ],
    'ambient-pad': [
      [0, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1]
    ]
  };
  const bank = variants[groove];
  return bank[Math.floor(rng() * bank.length)];
}

/**
 * Bộ soạn nhạc nền theo thuật toán (pure function, deterministic theo seed).
 * Tự chọn tông nhạc, vòng hợp âm, mẫu trống 16-step, bassline, motif giai điệu và bố cục đoạn
 * (Intro -> Groove -> Hook -> Outro) dựa trên prompt + mood + biến thể.
 */
export function composeBgmArrangement(options: {
  payload: BgmScriptPayload;
  durationSec: number;
  overrideGroove?: BgmGrooveSelection;
  variationSeed?: number;
  variationNumber?: number;
}): BgmArrangementPlan {
  const { payload, durationSec, overrideGroove = 'auto' } = options;
  const variationNumber = Math.max(1, Math.floor(options.variationNumber || 1));
  const profile = deriveBgmSynthProfileFromPayload(payload, overrideGroove);
  const safeBpm = Math.max(40, Math.min(220, Math.round(payload.bpm || 115)));
  const safeDuration = Math.max(5, Math.min(90, Math.round(durationSec || 30)));

  const promptFingerprint = `${payload.lyria_prompt_en}|${payload.mood}|${safeBpm}|${profile.groove}`;
  const baseHash = hashString32(promptFingerprint);
  const seed =
    typeof options.variationSeed === 'number' && Number.isFinite(options.variationSeed)
      ? ((options.variationSeed >>> 0) ^ baseHash) >>> 0
      : ((baseHash + Math.imul(variationNumber, 2654435761)) >>> 0);
  const rng = createSeededRng(seed);

  const lower = `${payload.lyria_prompt_en || ''} ${payload.mood || ''}`.toLowerCase();
  const minorHint =
    /\b(dark|sad|minor|drama|dramatic|mystery|tense|trap|drill|cyberpunk|epic|emotional|melancholic|serious|noir)\b|buồn|kịch tính|căng thẳng|bí ẩn|sâu lắng|trầm/i.test(
      lower
    );
  const majorHint =
    /\b(happy|bright|upbeat|cheerful|positive|corporate|playful|sunny|tropical|pop|inspirational)\b|vui|tích cực|tươi|năng lượng|hứng khởi/i.test(
      lower
    );

  let mode: 'major' | 'minor';
  if (minorHint && !majorHint) {
    mode = 'minor';
  } else if (majorHint && !minorHint) {
    mode = 'major';
  } else if (profile.groove === 'trap-modern' || profile.groove === 'cinematic-epic' || profile.groove === 'driving-synth') {
    mode = rng() < 0.72 ? 'minor' : 'major';
  } else {
    mode = rng() < 0.62 ? 'major' : 'minor';
  }

  // Pick a musical key root (MIDI 55..67 = G3..G4 range)
  const keyPool = [0, 2, 3, 4, 5, 7, 9, 10]; // C, D, Eb, E, F, G, A, Bb (clean warm keys)
  const keyPc = keyPool[Math.floor(rng() * keyPool.length)];
  const keyName = `${NOTE_NAMES[keyPc]}${mode === 'minor' ? 'm' : ''}`;
  const rootMidi = 48 + keyPc; // C3..Bb3
  const scale = mode === 'minor' ? MINOR_SCALE : MAJOR_SCALE;
  const pentatonic = mode === 'minor' ? MINOR_PENTATONIC : MAJOR_PENTATONIC;

  const progBank = mode === 'minor' ? MINOR_PROGRESSIONS : MAJOR_PROGRESSIONS;
  const progression = progBank[Math.floor(rng() * progBank.length)];

  const drumBank = DRUM_BANKS[profile.groove];
  const drumPattern = drumBank[Math.floor(rng() * drumBank.length)];

  const bassSteps = buildBassPatternForGroove(profile.groove, rng);

  // Compose a unique 16-step catchy motif on the chosen pentatonic scale
  const motifRhythmCandidates: number[][] = [
    [0, 3, 6, 8, 11, 14],
    [0, 2, 6, 10, 12, 14],
    [0, 4, 7, 10, 12],
    [0, 3, 5, 8, 12, 14],
    [2, 6, 8, 11, 14]
  ];
  const rhythmSteps = motifRhythmCandidates[Math.floor(rng() * motifRhythmCandidates.length)];
  const melodySteps: BgmArrangementPlan['melodySteps'] = [];
  let prevScaleIdx = Math.floor(rng() * pentatonic.length);
  for (let i = 0; i < rhythmSteps.length; i++) {
    const step = rhythmSteps[i];
    const nextStep = rhythmSteps[i + 1] ?? 16;
    const stepDelta = Math.floor(rng() * 5) - 2; // smooth melodic contour (-2..+2)
    prevScaleIdx = Math.max(0, Math.min(pentatonic.length + 2, prevScaleIdx + stepDelta));
    const octShift = prevScaleIdx >= pentatonic.length ? 12 : 0;
    const notePc = pentatonic[prevScaleIdx % pentatonic.length];
    const midi = 60 + keyPc + notePc + octShift;
    const dur = Math.max(1, Math.min(4, nextStep - step));
    melodySteps.push({
      step,
      midi,
      durationSteps: dur,
      velocity: i === 0 || step % 4 === 0 ? 0.85 : 0.65
    });
  }

  // Compose 16-step arpeggio shimmer pattern (used prominently in synthwave/house/ambient/hook)
  const arpOrderChoices = [
    [0, 1, 2, 1, 0, 2, 3, 2],
    [0, 2, 1, 3, 0, 2, 1, 2],
    [3, 2, 1, 0, 1, 2, 3, 1]
  ];
  const arpOrder = arpOrderChoices[Math.floor(rng() * arpOrderChoices.length)];
  const arpStride = profile.groove === 'driving-synth' || profile.groove === 'house-upbeat' ? 1 : 2;
  const arpSteps: BgmArrangementPlan['arpSteps'] = [];
  for (let s = 0; s < 16; s += arpStride) {
    arpSteps.push({
      step: s,
      chordToneIdx: arpOrder[s % arpOrder.length],
      octaveShift: s % 8 >= 6 ? 12 : 0,
      velocity: s % 4 === 0 ? 0.62 : 0.42
    });
  }

  // Compute number of 16-step bars to cover durationSec
  const step16Sec = 60 / safeBpm / 4;
  const totalBars = Math.max(4, Math.ceil(safeDuration / (step16Sec * 16)));
  const bars: ComposedBarPlan[] = [];
  for (let b = 0; b < totalBars; b++) {
    let section: ComposedBarPlan['section'];
    if (b === 0 && totalBars >= 6) {
      section = 'intro';
    } else if (b === totalBars - 1 && totalBars >= 6) {
      section = 'outro';
    } else if (b >= Math.floor(totalBars / 2)) {
      section = 'hook';
    } else {
      section = 'groove';
    }
    const degree = progression.degrees[b % 4];
    const chordMidis = buildDiatonicChordMidis(rootMidi, scale, degree, progression.addSeventh);
    const bassMidi = 36 + ((keyPc + scale[degree]) % 12); // Deep sub/bass register C2..B2
    const hasFill = b % 4 === 3 && section !== 'outro' && profile.groove !== 'ambient-pad';
    bars.push({
      barIndex: b,
      section,
      chordMidis,
      bassMidi,
      hasFill
    });
  }

  const signatureSummary = `${profile.label} · ${keyName} (${progression.name}) · ${drumPattern.name} · Biến thể #${variationNumber} · ${safeBpm} BPM`;

  return {
    groove: profile.groove,
    styleLabel: profile.label,
    keyName,
    mode,
    progressionName: progression.name,
    drumPatternName: drumPattern.name,
    variationNumber,
    seed,
    bpm: safeBpm,
    filterCutoffHz: profile.filterCutoffHz,
    swingRatio: profile.swingRatio,
    drumPattern,
    bassSteps,
    melodySteps,
    arpSteps,
    bars,
    signatureSummary
  };
}

/**
 * Đóng gói 2 kênh Float32 PCM (Stereo) thành file WAV 16-bit chuẩn RIFF.
 */
export function encodeStereoPcmToWavBytes(
  leftPcm: Float32Array,
  rightPcm: Float32Array,
  sampleRate = 24000
): Uint8Array {
  const numChannels = 2;
  const bitsPerSample = 16;
  const frameCount = Math.min(leftPcm.length, rightPcm.length);
  const dataSize = frameCount * numChannels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    const l = Math.max(-1, Math.min(1, leftPcm[i]));
    const r = Math.max(-1, Math.min(1, rightPcm[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}
