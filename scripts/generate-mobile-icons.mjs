#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const brandPath = path.join(root, 'apps', 'desktop', 'resources', 'icon.svg')
const mobileDir = path.join(root, 'apps', 'mobile')
const legacyDir = path.join(mobileDir, 'static', 'app-icons', 'android')
const resDir = path.join(mobileDir, 'nativeResources', 'android', 'res')

const brand = fs.readFileSync(brandPath, 'utf8')
const defsMatch = brand.match(/<defs>([\s\S]*?)<\/defs>/)
const groupMatch = brand.match(/<g\b[^>]*>([\s\S]*?)<\/g>/)
if (!defsMatch || !groupMatch) {
	throw new Error('无法从 FlowTask 品牌 SVG 读取渐变定义与立方体路径')
}

const defs = defsMatch[1]
	.replace(/<filter\b[\s\S]*?<\/filter>/g, '')
	.trim()
const cube = groupMatch[1].trim()
if (!defs.includes('flowtask-icon-top') || !cube.includes('flowtask-icon-check')) {
	throw new Error('FlowTask 品牌 SVG 结构与预期不符，拒绝生成默认或空白图标')
}

function render(svg, size) {
	const resvg = new Resvg(svg, {
		fitTo: { mode: 'width', value: size },
		background: 'rgba(0,0,0,0)'
	})
	const rendered = resvg.render()
	if (rendered.width !== size || rendered.height !== size) {
		throw new Error('图标渲染尺寸异常：' + rendered.width.toString() + 'x' + rendered.height.toString())
	}
	return rendered.asPng()
}

function legacySvg(size) {
	return [
		'<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 256 256">',
		'<defs>' + defs + '</defs>',
		'<rect x="0" y="0" width="256" height="256" rx="56" fill="#0B0F17"/>',
		'<rect x="1" y="1" width="254" height="254" rx="55" fill="none" stroke="#DCE8FF" stroke-opacity="0.10" stroke-width="2"/>',
		'<g transform="translate(46 46) scale(0.64)">' + cube + '</g>',
		'</svg>'
	].join('')
}

function adaptiveForegroundSvg(size) {
	return [
		'<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 108 108">',
		'<defs>' + defs + '</defs>',
		'<g transform="translate(13.04 13.04) scale(0.32)">' + cube + '</g>',
		'</svg>'
	].join('')
}

function writePng(target, bytes) {
	fs.mkdirSync(path.dirname(target), { recursive: true })
	fs.writeFileSync(target, bytes)
}

fs.mkdirSync(legacyDir, { recursive: true })
for (const [density, size] of [['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) {
	writePng(path.join(legacyDir, 'icon-' + size.toString() + '.png'), render(legacySvg(size), size))
	console.log('legacy', density, size)
}

for (const [density, size] of [['mdpi', 108], ['hdpi', 162], ['xhdpi', 216], ['xxhdpi', 324], ['xxxhdpi', 432]]) {
	writePng(
		path.join(resDir, 'drawable-' + density, 'icon_foreground.png'),
		render(adaptiveForegroundSvg(size), size)
	)
	console.log('adaptive foreground', density, size)
}

const adaptiveDir = path.join(resDir, 'mipmap-anydpi-v26')
const drawableDir = path.join(resDir, 'drawable')
fs.mkdirSync(adaptiveDir, { recursive: true })
fs.mkdirSync(drawableDir, { recursive: true })
fs.writeFileSync(
	path.join(adaptiveDir, 'icon.xml'),
	[
		'<?xml version="1.0" encoding="utf-8"?>',
		'<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">',
		'    <background android:drawable="@drawable/icon_background" />',
		'    <foreground android:drawable="@drawable/icon_foreground" />',
		'</adaptive-icon>',
		''
	].join('\n')
)
fs.writeFileSync(
	path.join(drawableDir, 'icon_background.xml'),
	[
		'<?xml version="1.0" encoding="utf-8"?>',
		'<vector xmlns:android="http://schemas.android.com/apk/res/android"',
		'    android:width="108dp"',
		'    android:height="108dp"',
		'    android:viewportWidth="108"',
		'    android:viewportHeight="108">',
		'    <path android:fillColor="#0B0F17" android:pathData="M0,0h108v108h-108z" />',
		'</vector>',
		''
	].join('\n')
)
console.log('adaptive icon XML generated from', path.relative(root, brandPath))
