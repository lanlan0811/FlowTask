export interface SegmentOption {
	value: string
	label: string
}

export interface TaskChoice {
	id: string
	title: string
	revision: number
	status: string
	depth: number
	parentId: string | null
}
