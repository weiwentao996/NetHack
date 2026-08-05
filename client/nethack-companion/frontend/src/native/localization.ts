const EXACT_GAME_TEXT: Record<string, string> = {
  '--More--': '--更多--',
  'Press any key to continue': '按任意键继续',
  'Press any key to close': '按任意键关闭',
  'Space: next page · Esc: close': '空格：下一页 · Esc：关闭',
  'Who are you?': '你叫什么名字？',
  'What do you want to use or apply?': '你想使用什么？',
  'What do you want to eat?': '你想吃什么？',
  'What do you want to drink?': '你想喝什么？',
  'What do you want to read?': '你想阅读什么？',
  'What do you want to wield?': '你想装备什么武器？',
  'What do you want to wear?': '你想穿戴什么？',
  'What do you want to take off?': '你想脱下什么？',
  'What do you want to drop?': '你想丢下什么？',
  'What do you want to throw?': '你想投掷什么？',
  'What do you want to zap?': '你想使用哪根魔杖？',
  'What do you want to put on?': '你想戴上什么？',
  'What do you want to remove?': '你想取下什么？',
  'What do you want to name?': '你想给什么命名？',
  'What do you want to look at:': '你想查看什么：',
  'What do you want to do?': '你想做什么？',
  'Extended command (#)': '扩展命令 (#)',
  'Search menu': '搜索菜单',
  'Inventory': '物品栏',
  'Discoveries': '已发现事物',
  'Pick a role or profession': '选择职业',
  'Pick a race or species': '选择种族',
  'Pick a gender': '选择性别',
  'Pick a gender or sex': '选择性别',
  'Pick an alignment': '选择阵营',
  'Pick an alignment or creed': '选择阵营',
  'Shall I pick a character for you?': '要由游戏为你创建角色吗？',
  "Shall I pick a character's role, race, gender, and alignment for you?": '要由游戏为你选择职业、种族、性别和阵营吗？',
  "Shall I pick character's race, role, gender and alignment for you?": '要由游戏为你选择种族、职业、性别和阵营吗？',
  'Is this ok?': '角色设定是否正确？',
  'Yes; start game': '确认，开始冒险',
  'No; choose role again': '重新选择角色',
  'Not yet; choose another name': '修改角色名称',
  'You cannot move the boulder.': '你推不动这块巨石。',
  'You attack thin air.': '你击中了空气。',
  'You stop.': '你停了下来。',
  'You wait.': '你等待了一回合。',
  'You feel weak.': '你感到虚弱。',
  'Never mind.': '算了。',
  'That is a silly thing to eat.': '那东西可不能吃。',
  'You have nothing to eat.': '你没有可吃的东西。',
  'You have nothing to drink.': '你没有可喝的东西。',
  'You have nothing to read.': '你没有可阅读的东西。',
  'Random': '随机',
  'Quit': '退出',
}

const PHRASE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/^You read: "Move diagonally with 1 9 3 7"\.?$/i, '你读到：“使用 1 9 3 7 进行斜向移动”。'],
  [/^You read: "(.+)"\.?$/i, '你读到：“$1”。'],
  [/^读到\s*[:：]?\s*["“](.+)["”]。?$/i, '读到：“$1”。'],
  [/^You see here (?:(?:an?|the) )?(.+)\.$/i, '你在这里看到$1。'],
  [/^You see (?:(?:an?|the) )?(.+)\.$/i, '你看到$1。'],
  [/^You hear (.+)\.$/i, '你听到$1。'],
  [/^You feel (.+)\.$/i, '你感到$1。'],
  [/^There is (.+) here\.$/i, '这里有$1。'],
  [/^The door opens\.$/i, '门打开了。'],
  [/^The door closes\.$/i, '门关上了。'],
  [/^The door resists!$/i, '门纹丝不动！'],
  [/^You bump into (?:a|the) door\.$/i, '你撞到了门。'],
  [/^You cannot move diagonally into an intact doorway\.$/i, '你不能斜向穿过完好的门。'],
  [/^This door is locked\.$/i, '这扇门锁着。'],
  [/^In what direction\?$/i, '哪个方向？'],
  [/^Really quit\?$/i, '确定退出吗？'],
  [/^Save the game\?$/i, '保存游戏吗？'],
  [/^Unknown command ['"]?(.+?)['"]?\.$/i, '未知命令：$1。'],
  [/^You kill (.+)!$/i, '你杀死了$1！'],
  [/^You destroy (.+)!$/i, '你摧毁了$1！'],
  [/^You pick up (.+)\.$/i, '你捡起了$1。'],
  [/^You drop (.+)\.$/i, '你丢下了$1。'],
  [/^You swap places with (.+)\.$/i, '你和$1交换了位置。'],
  [/^You displace (.+)\.$/i, '你挤开了$1。'],
  [/^(.+) bites!$/i, '$1咬中了你！'],
  [/^(.+) scratches!$/i, '$1抓伤了你！'],
  [/^(.+) hits!$/i, '$1击中了你！'],
  [/^(.+) misses\.$/i, '$1没有击中。'],
  [/^You miss (.+)\.$/i, '你没有击中$1。'],
  [/^You hit (.+)[.!]$/i, '你击中了$1！'],
  [/^Welcome to NetHack.*$/i, '欢迎来到 NetHack！'],
  [/^Hello (.+), welcome to NetHack.*$/i, '你好，$1，欢迎来到 NetHack！'],
  [/^Shall I pick (.+) for you\?$/i, '要由游戏为你选择$1吗？'],
  [/^(.+?) the (lawful|neutral|chaotic) (male|female) (human|dwarf|gnome|elf|orc) (.+)$/i, '角色：$1 · 职业：$5 · 种族：$4 · 性别：$3 · 阵营：$2'],
  [/^(.+?) the (.+)$/i, '$1，$2'],
  [/^You have (.+) gold pieces?\.$/i, '你有 $1 枚金币。'],
  [/^You descend the stairs\.$/i, '你走下了楼梯。'],
  [/^You climb up the stairs\.$/i, '你走上了楼梯。'],
  [/^You are beginning to feel hungry\.$/i, '你开始感到饥饿。'],
  [/^You are carrying too much to get through\.$/i, '你携带的东西太多，无法通过。'],
]

const WORD_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bblessed\b/gi, '受祝福的'], [/\buncursed\b/gi, '未诅咒的'], [/\bcursed\b/gi, '被诅咒的'],
  [/\bgold pieces?\b/gi, '金币'], [/\bfood ration\b/gi, '食物口粮'], [/\bapple\b/gi, '苹果'], [/\bcarrot\b/gi, '胡萝卜'], [/\bcorpse\b/gi, '尸体'],
  [/\bpotion\b/gi, '药水'], [/\bscroll\b/gi, '卷轴'], [/\bspellbook\b/gi, '魔法书'], [/\bwand\b/gi, '魔杖'], [/\bring\b/gi, '戒指'],
  [/\blong sword\b/gi, '长剑'], [/\bshort sword\b/gi, '短剑'], [/\bdagger\b/gi, '匕首'], [/\bbow\b/gi, '弓'], [/\barrow\b/gi, '箭'],
  [/\bshield\b/gi, '盾牌'], [/\bhelmet\b/gi, '头盔'], [/\bboots\b/gi, '靴子'], [/\bgloves\b/gi, '手套'], [/\bcloak\b/gi, '斗篷'], [/\barmor\b/gi, '护甲'],
  [/\bstaircase up\b/gi, '向上的楼梯'], [/\bstaircase down\b/gi, '向下的楼梯'], [/\bdoorway\b/gi, '门口'], [/\bdoor\b/gi, '门'], [/\bfountain\b/gi, '喷泉'], [/\baltar\b/gi, '祭坛'], [/\bboulder\b/gi, '巨石'], [/\btrap\b/gi, '陷阱'],
  [/\bkitten\b/gi, '小猫'], [/\blittle dog\b/gi, '小狗'], [/\bjackal\b/gi, '豺狼'], [/\bfox\b/gi, '狐狸'], [/\bnewt\b/gi, '蝣螈'], [/\blichen\b/gi, '地衣怪'], [/\bgrid bug\b/gi, '电网虫'], [/\bgoblin\b/gi, '哥布林'], [/\borc\b/gi, '兽人'], [/\bkobold\b/gi, '狗头人'],
  [/\bArcheologist\b/gi, '考古学家'], [/\bBarbarian\b/gi, '野蛮人'], [/\bCaveman\b/gi, '穴居人'], [/\bCavewoman\b/gi, '穴居女'],
  [/\bHealer\b/gi, '医师'], [/\bKnight\b/gi, '骑士'], [/\bMonk\b/gi, '武僧'], [/\bPriest\b/gi, '祭司'], [/\bPriestess\b/gi, '女祭司'],
  [/\bRanger\b/gi, '游侠'], [/\bRogue\b/gi, '盗贼'], [/\bSamurai\b/gi, '武士'], [/\bTourist\b/gi, '游客'], [/\bValkyrie\b/gi, '女武神'], [/\bWizard\b/gi, '巫师'],
  [/\blawful\b/gi, '守序'], [/\bneutral\b/gi, '中立'], [/\bchaotic\b/gi, '混乱'],
  [/\bmale\b/gi, '男性'], [/\bfemale\b/gi, '女性'], [/\bhuman\b/gi, '人类'], [/\bdwarf\b/gi, '矮人'], [/\bgnome\b/gi, '侏儒'], [/\belf\b/gi, '精灵'],
]

export function localizeGameText(value: string) {
  const source = value.trim()
  if (!source) return value
  const hint = source.match(/\s*(\[[^\]]+\])$/)?.[1] || ''
  const content = hint ? source.slice(0, source.lastIndexOf(hint)).trimEnd() : source
  let localized = EXACT_GAME_TEXT[content] || content
  for (const [pattern, replacement] of PHRASE_REPLACEMENTS) {
    if (pattern.test(localized)) {
      localized = localized.replace(pattern, replacement)
      break
    }
  }
  localized = localized.replace(/This \[\s*\] is locked\. Kick it with ["“](.+?)["”]\.?/i, '这扇门锁着。按“$1”键踢门。')
  localized = localized.replace(/This (.+?) is locked\. Kick it with ["“](.+?)["”]\.?/i, '这个$1锁着。按“$2”键踢它。')
  localized = localized.replace(/Kick it with ["“](.+?)["”]/gi, '按“$1”键踢它')
  localized = localized.replace(/([。！？])”[。！？]$/, '$1”')
  for (const [pattern, replacement] of WORD_REPLACEMENTS) localized = localized.replace(pattern, replacement)
  localized = localized.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1')
  if (hint) localized = `${localized} ${hint}`
  const prefix = value.slice(0, value.length - value.trimStart().length)
  const suffix = value.slice(value.trimEnd().length)
  return `${prefix}${localized}${suffix}`
}

export function gamePromptText(value: string) {
  return localizeGameText(value).replace(/\s*\[[^\]]+\]\s*$/, '').trim()
}

export function gamePromptChoices(value: string) {
  const choices = value.trim().match(/\[([a-zA-Z#]+)\]\s*$/)?.[1] || ''
  return choices
}

const STATUS_VALUES: Record<string, string> = {
  Lawful: '守序', Neutral: '中立', Chaotic: '混乱', Unaligned: '无阵营',
  Satiated: '过饱', Hungry: '饥饿', Weak: '虚弱', Fainting: '昏厥中', Fainted: '已昏厥', Starved: '饿死',
  Burdened: '负重', Stressed: '吃力', Strained: '艰难', Overtaxed: '超重', Overloaded: '严重超重',
}

export function localizeStatusValue(field: number, value: string) {
  const translated = STATUS_VALUES[value] || value
  if (field === 20) return translated.replace(/^Dlvl:/, '层:')
  return translated
}
