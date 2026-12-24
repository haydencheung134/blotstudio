export interface HistoryStepResult {
  tableName: string
  entityId: string
}

export interface HistoryStatus {
  canUndo: boolean
  canRedo: boolean
}

export interface HistoryStepResponse {
  result: HistoryStepResult[] | null
  status: HistoryStatus
}

// K-2 (Prompt 282): the Undo / Redo ▾ lists, newest first, at most 10 each; `seq` is the step's command number (choose it to go down to it)
export interface HistoryListEntry {
  seq: number
  name: string
}

export interface HistoryList {
  undo: HistoryListEntry[]
  redo: HistoryListEntry[]
}

export interface HistoryStepsResponse extends HistoryStepResponse {
  steps: number
}

export interface HistoryStepToken {
  seq: number
  id: number
}

export interface HistoryApi {
  undo(): Promise<HistoryStepResponse>
  redo(): Promise<HistoryStepResponse>
  status(): Promise<HistoryStatus>
  setActiveFigurePanel(panelId: string | null): Promise<void>
  // UI-31 (Prompt 173): the token of the latest step, and undo only while that step is still the latest one (null result = nothing undone)
  latestStep(): Promise<HistoryStepToken | null>
  undoIfLatest(token: HistoryStepToken | null): Promise<HistoryStepResponse>
  list(): Promise<HistoryList>
  undoTo(seq: number): Promise<HistoryStepsResponse>
  redoTo(seq: number): Promise<HistoryStepsResponse>
}
