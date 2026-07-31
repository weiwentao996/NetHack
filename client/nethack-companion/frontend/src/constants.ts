import type {GameConfig, GameDiscovery, GameStatus, PublicAIConfig} from '../bindings/nethack/client'

/** NetHack 结构化引擎的地图逻辑尺寸（固定，不随窗口缩放）。 */
export const MAP_WIDTH = 80
export const MAP_HEIGHT = 21

/** 游戏消息/画面文本的最大保留条数。 */
export const MAX_MESSAGES = 200

export const NETHACK_COLORS = ['#778078', '#ef8c79', '#9ee27f', '#d9b96e', '#82a9d8', '#c79bd8', '#80c9bf', '#d8e0da', '#707973', '#ff9f8c', '#b3f28f', '#efd27e', '#91baf0', '#ddb0ef', '#91dfd3', '#ffffff']

// This is NetHack's cond_idx order: severity ranking first, option name second.
export const CONDITION_LABELS: Array<[number, string, string, string]> = [
  [0x00000200, 'Grab', 'Grb', 'Gr'], [0x00200000, 'Strngl', 'Stngl', 'Str'],
  [0x00000080, 'FoodPois', 'Fpois', 'Poi'], [0x00040000, 'Slime', 'Slim', 'Slm'], [0x00100000, 'Stone', 'Ston', 'Sto'], [0x01000000, 'TermIll', 'Ill', 'Ill'],
  [0x00002000, 'InLava', 'Lav', 'La'],
  [0x00000002, 'Blind', 'Blnd', 'Bl'], [0x00000008, 'Conf', 'Cnf', 'Cf'], [0x00000010, 'Deaf', 'Def', 'Df'], [0x00000040, 'Fly', 'Fly', 'Fl'],
  [0x00000400, 'Hallu', 'Hal', 'Hl'], [0x00004000, 'Lev', 'Lev', 'Lv'], [0x00010000, 'Ride', 'Rid', 'Rd'], [0x00400000, 'Stun', 'Stun', 'St'],
  [0x00000020, 'Iron', 'Irn', 'Fe'], [0x00800000, 'Submrg', 'Subm', 'Sm'],
  [0x00000001, 'Bare', 'Bar', 'Bh'], [0x00000004, 'Busy', 'Bsy', 'By'], [0x00000100, 'Glow', 'Glo', 'Gl'], [0x00000800, 'Held', 'Hld', 'Hd'],
  [0x20000000, 'UHold', 'UHld', 'UHd'], [0x00001000, 'Icy', 'Icy', 'Ic'], [0x00008000, 'Parlyz', 'Para', 'Par'], [0x00020000, 'Zzz', 'Zzz', 'Zz'],
  [0x00080000, 'Slip', 'Slp', 'Sl'], [0x02000000, 'Teth', 'Tth', 'Te'], [0x04000000, 'Trap', 'Trp', 'Tr'], [0x08000000, 'Out', 'Out', 'KO'],
  [0x10000000, 'WLegs', 'Leg', 'Lg'],
]

export const STATUS_FORMATS: Record<number, string> = {
  0: '%s', 1: ' St:%s', 2: ' Dx:%s', 3: ' Co:%s', 4: ' In:%s', 5: ' Wi:%s', 6: ' Ch:%s', 7: ' %s',
  8: ' S:%s', 9: ' %s', 10: ' %s', 11: ' Pw:%s', 12: '(%s)', 13: ' Xp:%s', 14: ' AC:%s', 15: ' HD:%s',
  16: ' T:%s', 17: ' %s', 18: ' HP:%s', 19: '(%s)', 20: '%s', 21: '/%s', 22: '%s', 23: ' %s', 24: ' %s', 25: ' %s', 26: ' %s',
}

export const STATUS_LINE_ONE = [0, 1, 2, 3, 4, 5, 6, 7, 8]
export const STATUS_LINE_TWO = [20, 10, 18, 19, 11, 12, 14, 13, 21, 15, 16, 17, 9, 22, 23, 24, 25, 26]

export const ENCUMBRANCE_LABELS: Record<string, [string, string]> = {
  Burdened: ['Burden', 'Brd'], Stressed: ['Stress', 'Strs'], Strained: ['Strain', 'Strn'],
  Overtaxed: ['Overtax', 'Ovtx'], Overloaded: ['Overload', 'Ovld'],
}

export const LANGUAGES = ['简体中文', '繁體中文', '日本語', '한국어', 'English', 'Español', 'Deutsch', 'Français']
export const ROLES = ['Archeologist', 'Barbarian', 'Caveman', 'Healer', 'Knight', 'Monk', 'Priest', 'Ranger', 'Rogue', 'Samurai', 'Tourist', 'Valkyrie', 'Wizard']
export const RACES = ['human', 'elf', 'dwarf', 'gnome', 'orc']
export const GENDERS = ['male', 'female']
export const ALIGNMENTS = ['lawful', 'neutral', 'chaotic']

export const defaultConfig: PublicAIConfig = {
  provider: 'deepseek',
  baseURL: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  targetLanguage: '简体中文',
  hasAPIKey: false,
}

export const defaultGameConfig: GameConfig = {
  executable: '', arguments: '', workingDirectory: '', playerName: '', role: '', race: '', gender: '', alignment: '',
}

export const defaultGameDiscovery: GameDiscovery = {
  candidates: [],
  sourceRoot: '',
  managedDirectory: '',
  buildRequired: false,
  message: '正在查找 NetHack…',
}

export const defaultGameStatus: GameStatus = {
  running: false,
  pid: 0,
  executable: '',
  startedAt: '',
  exitCode: -1,
  message: '尚未启动游戏',
}
