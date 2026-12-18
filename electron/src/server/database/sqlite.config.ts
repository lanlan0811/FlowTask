import { TypeOrmModuleOptions } from '@nestjs/typeorm'
import { join } from 'path'
import { getDataDir } from '../paths'

/**
 * 生成 SQLite 数据源配置
 *
 * 数据库文件路径解析优先级：
 * 1. DB_SQLITE_PATH 环境变量（完整文件路径，含文件名）
 * 2. FLOWTASK_DATA_DIR 环境变量目录 + flowtask.db
 * 3. ~/.flowtask/flowtask.db（默认）
 */
export const getSqliteConfig = (): TypeOrmModuleOptions => {
  // 优先使用 DB_SQLITE_PATH 完整路径，其次使用数据目录 + 默认文件名
  const dbPath = process.env.DB_SQLITE_PATH || join(getDataDir(), 'flowtask.db')

  return {
    type: 'better-sqlite3',
    database: dbPath,
    entities: [join(__dirname, '..', 'entities', '*.{ts,js}')],
    migrations: [join(__dirname, '..', 'migrations', '*.{ts,js}')],
    migrationsRun: true,
    migrationsTableName: 'migrations',
    synchronize: false,
    logging: process.env.DB_LOGGING === 'true'
  }
}
