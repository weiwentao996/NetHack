import type {GameConfig, GameDiscovery, GameStatus, PublicAIConfig} from '../bindings/nethack/client'

/** NetHack 结构化引擎的地图逻辑尺寸（固定，不随窗口缩放）。 */
export const MAP_WIDTH = 80
export const MAP_HEIGHT = 21

/** 游戏消息/画面文本的最大保留条数。 */
export const MAX_MESSAGES = 200

export const NETHACK_COLORS = ['#778078', '#ef8c79', '#9ee27f', '#d9b96e', '#82a9d8', '#c79bd8', '#80c9bf', '#d8e0da', '#707973', '#ff9f8c', '#b3f28f', '#efd27e', '#91baf0', '#ddb0ef', '#91dfd3', '#ffffff']

// This is NetHack's cond_idx order: severity ranking first, option name second.
export const CONDITION_LABELS: Array<[number, string, string, string]> = [
  [0x00000200, '被抓', '抓', '抓'], [0x00200000, '窒息', '窒', '窒'],
  [0x00000080, '食物中毒', '中毒', '毒'], [0x00040000, '黏液化', '黏液', '黏'], [0x00100000, '石化', '石化', '石'], [0x01000000, '重病', '病', '病'],
  [0x00002000, '岩浆中', '岩浆', '浆'],
  [0x00000002, '失明', '盲', '盲'], [0x00000008, '混乱', '乱', '乱'], [0x00000010, '失聪', '聋', '聋'], [0x00000040, '飞行', '飞', '飞'],
  [0x00000400, '幻觉', '幻', '幻'], [0x00004000, '漂浮', '浮', '浮'], [0x00010000, '骑乘', '骑', '骑'], [0x00400000, '眩晕', '晕', '晕'],
  [0x00000020, '铁链', '链', '链'], [0x00800000, '水下', '潜', '潜'],
  [0x00000001, '赤身', '裸', '裸'], [0x00000004, '忙碌', '忙', '忙'], [0x00000100, '发光', '光', '光'], [0x00000800, '被困', '困', '困'],
  [0x20000000, '被压制', '压制', '压'], [0x00001000, '冰冻', '冻', '冻'], [0x00008000, '麻痹', '麻', '麻'], [0x00020000, '昏睡', '睡', '睡'],
  [0x00080000, '滑倒', '滑', '滑'], [0x02000000, '拴住', '拴', '拴'], [0x04000000, '陷阱', '陷', '陷'], [0x08000000, '昏迷', '昏', '昏'],
  [0x10000000, '腿伤', '伤腿', '伤'],
]

export const STATUS_FORMATS: Record<number, string> = {
  0: '%s', 1: ' 力:%s', 2: ' 敏:%s', 3: ' 体:%s', 4: ' 智:%s', 5: ' 感:%s', 6: ' 魅:%s', 7: ' %s',
  8: ' 金:%s', 9: ' %s', 10: ' %s', 11: ' 魔:%s', 12: '(%s)', 13: ' 经验:%s', 14: ' 护甲:%s', 15: ' 等级:%s',
  16: ' 回合:%s', 17: ' %s', 18: ' 生命:%s', 19: '(%s)', 20: '%s', 21: '/%s', 22: '%s', 23: ' %s', 24: ' %s', 25: ' %s', 26: ' %s',
}

export const STATUS_LINE_ONE = [0, 1, 2, 3, 4, 5, 6, 7, 8]
export const STATUS_LINE_TWO = [20, 10, 18, 19, 11, 12, 14, 13, 21, 15, 16, 17, 9, 22, 23, 24, 25, 26]

export const ENCUMBRANCE_LABELS: Record<string, [string, string]> = {
  Burdened: ['负重', '重'], Stressed: ['吃力', '累'], Strained: ['艰难', '艰'],
  Overtaxed: ['超重', '超'], Overloaded: ['严重超重', '超'],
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
