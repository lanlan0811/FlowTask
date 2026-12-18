import { Controller, Post, Req, Res } from '@nestjs/common'
import { Request, Response } from 'express'
import multer from 'multer'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

// 临时上传目录
const UPLOAD_DIR = path.join(os.tmpdir(), 'flowtask-uploads')
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true })
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req: Express.Request, _file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => cb(null, UPLOAD_DIR),
    filename: (_req: Express.Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
      const ext = path.extname(file.originalname)
      const name = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + ext
      cb(null, name)
    }
  }),
  limits: { fileSize: 20 * 1024 * 1024 } // 20MB
})

// 支持的文本格式
const TEXT_EXTENSIONS = new Set(['.txt', '.json', '.md', '.csv', '.xml', '.yaml', '.yml', '.log', '.js', '.ts', '.py', '.html', '.css'])

// 支持的 Office 格式
const OFFICE_EXTENSIONS: Record<string, string> = {
  '.docx': 'word',
  '.xlsx': 'excel',
  '.xls': 'excel',
  '.pptx': 'powerpoint',
  '.ppt': 'powerpoint'
}

// 支持的图片格式
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg'])

interface ParseResult {
  success: boolean
  content: string
  fileName: string
  fileType: string
  mimeType: string
  size: number
  error?: string
}

@Controller('api/files')
export class FileUploadController {
  @Post('parse')
  async parseFile(@Req() req: Request, @Res() res: Response): Promise<void> {
    // 使用 multer 处理上传
    const multerSingle = upload.single('file')
    multerSingle(req as any, res as any, async (err: any) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({ success: false, error: '文件大小超过 20MB 限制' })
            return
          }
          res.status(400).json({ success: false, error: `上传错误: ${err.message}` })
          return
        }
        res.status(500).json({ success: false, error: err.message })
        return
      }

      const file = (req as any).file
      if (!file) {
        res.status(400).json({ success: false, error: '未收到文件' })
        return
      }

      try {
        const result = await this._parseFile(file)
        // 解析完成后删除临时文件
        try { fs.unlinkSync(file.path) } catch { /* 忽略 */ }
        res.json(result)
      } catch (e: unknown) {
        try { fs.unlinkSync(file.path) } catch { /* 忽略 */ }
        res.status(500).json({
          success: false,
          error: e instanceof Error ? e.message : '文件解析失败',
          fileName: file.originalname
        })
      }
    })
  }

  private async _parseFile(file: Express.Multer.File): Promise<ParseResult> {
    const ext = path.extname(file.originalname).toLowerCase()
    const mimeType = file.mimetype || 'application/octet-stream'
    const baseResult = {
      fileName: file.originalname,
      mimeType,
      size: file.size,
      fileType: 'unknown' as string
    }

    // 文本文件：直接读取
    if (TEXT_EXTENSIONS.has(ext)) {
      const content = fs.readFileSync(file.path, 'utf-8')
      return {
        ...baseResult,
        success: true,
        content,
        fileType: 'text'
      }
    }

    // Word 文档
    if (ext === '.docx') {
      try {
        const mammoth = require('mammoth')
        const result = await mammoth.extractRawText({ path: file.path })
        return {
          ...baseResult,
          success: true,
          content: result.value || '',
          fileType: 'word'
        }
      } catch (e: unknown) {
        return { ...baseResult, success: false, content: '', fileType: 'word', error: `Word 解析失败: ${e instanceof Error ? e.message : '未知错误'}` }
      }
    }

    // Excel 文件
    if (ext === '.xlsx' || ext === '.xls') {
      try {
        const XLSX = require('xlsx')
        const workbook = XLSX.readFile(file.path)
        const sheets = workbook.SheetNames.map((name: string) => {
          const sheet = workbook.Sheets[name]
          const csv = XLSX.utils.sheet_to_csv(sheet)
          return `【工作表: ${name}】\n${csv}`
        })
        return {
          ...baseResult,
          success: true,
          content: sheets.join('\n\n'),
          fileType: 'excel'
        }
      } catch (e: unknown) {
        return { ...baseResult, success: false, content: '', fileType: 'excel', error: `Excel 解析失败: ${e instanceof Error ? e.message : '未知错误'}` }
      }
    }

    // PowerPoint 文件
    if (ext === '.pptx' || ext === '.ppt') {
      try {
        // 尝试使用简单的文本提取
        const AdmZip = require('adm-zip')
        const JSZip = require('jszip')
        let content = ''
        try {
          // 尝试用 JSZip 读取 pptx（本质是 zip）
          const zipData = fs.readFileSync(file.path)
          const jszip = await JSZip.loadAsync(zipData)
          const slideFiles: string[] = []
          jszip.forEach((_relativePath: string, zipEntry: any) => {
            if (zipEntry.name.startsWith('ppt/slides/slide') && zipEntry.name.endsWith('.xml')) {
              slideFiles.push(zipEntry.name)
            }
          })
          slideFiles.sort()
          const slideTexts: string[] = []
          for (const slideFile of slideFiles) {
            const xmlContent = await jszip.file(slideFile)!.async('text')
            // 提取 XML 中的文本内容
            const texts = xmlContent.match(/<a:t[^>]*>([^<]+)<\/a:t>/g)
            if (texts) {
              const slideText = texts.map((t: string) => t.replace(/<a:t[^>]*>/, '').replace('</a:t>', '')).join(' ')
              slideTexts.push(slideText)
            }
          }
          content = slideTexts.map((t: string, i: number) => `【幻灯片 ${i + 1}】\n${t}`).join('\n\n')
        } catch {
          content = `[PowerPoint 文件: ${file.originalname}，共 ${file.size} 字节]`
        }
        return {
          ...baseResult,
          success: true,
          content: content || `[PowerPoint 文件: ${file.originalname}]`,
          fileType: 'powerpoint'
        }
      } catch (e: unknown) {
        return { ...baseResult, success: false, content: '', fileType: 'powerpoint', error: `PPT 解析失败: ${e instanceof Error ? e.message : '未知错误'}` }
      }
    }

    // 图片文件：返回文件路径（前端用 base64）
    if (IMAGE_EXTENSIONS.has(ext)) {
      const buf = fs.readFileSync(file.path)
      const base64 = buf.toString('base64')
      const dataUrl = `data:${mimeType};base64,${base64}`
      return {
        ...baseResult,
        success: true,
        content: dataUrl,
        fileType: 'image'
      }
    }

    // 未知格式：尝试作为文本读取
    try {
      const content = fs.readFileSync(file.path, 'utf-8')
      return {
        ...baseResult,
        success: true,
        content,
        fileType: 'text'
      }
    } catch {
      return {
        ...baseResult,
        success: false,
        content: '',
        fileType: 'unknown',
        error: `不支持的文件格式: ${ext || '未知'}`
      }
    }
  }
}