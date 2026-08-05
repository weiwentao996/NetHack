import assert from 'node:assert/strict'
import test from 'node:test'
import {gamePromptChoices, gamePromptText, localizeGameText, localizeStatusValue} from '../src/native/localization.ts'

test('localizes common NetHack messages without changing their controls', () => {
  assert.equal(localizeGameText('You read: "Move diagonally with 1 9 3 7".'), '你读到：“使用 1 9 3 7 进行斜向移动”。')
  assert.equal(localizeGameText('In what direction?'), '哪个方向？')
})

test('localizes common item descriptions as natural Chinese', () => {
  assert.equal(localizeGameText('You see here an uncursed potion.'), '你在这里看到未诅咒的药水。')
  assert.equal(localizeGameText('  You see a blessed long sword.  '), '  你看到受祝福的长剑。  ')
})

test('translates core-prefixed read messages and quoted door instructions', () => {
  assert.equal(localizeGameText('读到: "This [ ] is locked. Kick it with "k"."'), '读到：“这扇门锁着。按“k”键踢门。”')
})

test('localizes alignment, encumbrance, and dungeon status values', () => {
  assert.equal(localizeStatusValue(7, 'Lawful'), '守序')
  assert.equal(localizeStatusValue(9, 'Burdened'), '负重')
  assert.equal(localizeStatusValue(20, 'Dlvl:7'), '层:7')
})

test('localizes character creation menus and roles', () => {
  assert.equal(localizeGameText('Pick a gender or sex'), '选择性别')
  assert.equal(localizeGameText('Pick an alignment or creed'), '选择阵营')
  assert.equal(localizeGameText('Valkyrie'), '女武神')
  assert.equal(localizeGameText('Is this ok? [ynq]'), '角色设定是否正确？ [ynq]')
  assert.equal(localizeGameText('Yes; start game'), '确认，开始冒险')
  assert.equal(localizeGameText('No; choose role again'), '重新选择角色')
  assert.equal(localizeGameText('netter the lawful female human Valkyrie'), '角色：netter · 职业：女武神 · 种族：人类 · 性别：女性 · 阵营：守序')
})

test('recognizes the real character creation prompt and keeps its shortcut keys', () => {
  const prompt = "Shall I pick character's race, role, gender and alignment for you? [ynaq]"
  assert.equal(localizeGameText(prompt), '要由游戏为你选择种族、职业、性别和阵营吗？ [ynaq]')
  assert.equal(gamePromptText(prompt), '要由游戏为你选择种族、职业、性别和阵营吗？')
  assert.equal(gamePromptChoices(prompt), 'ynaq')
})

test('leaves unknown names, numbers, and shortcut text unchanged', () => {
  assert.equal(localizeGameText('Artemis42'), 'Artemis42')
  assert.equal(localizeGameText('[a-z] 123 #quit'), '[a-z] 123 #quit')
})
