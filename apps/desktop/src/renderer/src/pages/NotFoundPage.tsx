import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'

export function NotFoundPage() {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <EmptyState
        icon={Compass}
        title="页面不存在"
        description="当前地址没有对应的界面，请从左侧导航重新进入。"
        action={
          <Button asChild>
            <Link to="/tasks">返回任务</Link>
          </Button>
        }
      />
    </div>
  )
}
