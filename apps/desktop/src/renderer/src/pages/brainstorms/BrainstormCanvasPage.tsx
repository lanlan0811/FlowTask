import { useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  BrainstormWorkbench,
  BrainstormWorkbenchAdapterProvider,
  type BrainstormWorkbenchAdapter
} from '@flowtask/brainstorm-workbench'

export function BrainstormCanvasPage() {
  const { brainstormId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const adapter = useMemo<BrainstormWorkbenchAdapter>(
    () => ({
      brainstorm: window.flowtask.brainstorm,
      tasks: { tree: window.flowtask.tasks.tree }
    }),
    []
  )
  return (
    <BrainstormWorkbenchAdapterProvider adapter={adapter}>
      <div className="ft-appearance-island" data-appearance-island="true">
        <BrainstormWorkbench
          brainstormId={brainstormId ?? ''}
          focusNodeId={searchParams.get('node')}
          onBack={() => navigate('/brainstorms')}
          onOpenBrainstorm={(id) => navigate(`/brainstorms/${id}`)}
          onOpenTask={(id) => navigate(`/tasks/${id}`)}
        />
      </div>
    </BrainstormWorkbenchAdapterProvider>
  )
}
