import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  BrainstormWorkbench,
  BrainstormWorkbenchAdapterProvider,
  type BrainstormWorkbenchAdapter
} from '@flowtask/brainstorm-workbench'
import type { Brainstorm } from '@flowtask/contracts'
import { DeleteBrainstormDialog } from '@/components/brainstorms/DeleteBrainstormDialog'

export function BrainstormCanvasPage() {
  const { brainstormId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [deleteTarget, setDeleteTarget] = useState<Brainstorm | null>(null)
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
          onDeleteStorm={(storm) => setDeleteTarget(storm)}
        />
      </div>
      <DeleteBrainstormDialog
        storm={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => navigate('/brainstorms', { replace: true })}
      />
    </BrainstormWorkbenchAdapterProvider>
  )
}
