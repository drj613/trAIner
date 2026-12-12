import type { ProgramDay, WorkoutLogEntry } from '@/lib/programs/types';
import { buildInitialCells, type CellMap } from './cellMap';
import { parseCellToSet } from './sessionState';

function exercises(day: ProgramDay) {
  return day.sections.flatMap(section => section.groups.flatMap(group => group.exercises));
}

export function preserveEditedSession(
  before: ProgramDay,
  after: ProgramDay,
  cells: CellMap,
  entries: WorkoutLogEntry[]
) {
  const next = { ...buildInitialCells(after), ...cells };
  const units = new Map(exercises(before).map(ex => [ex.id, ex.unit ?? 'lb']));
  for (const ex of exercises(after)) {
    const unit = units.get(ex.id);
    if (!unit || unit === (ex.unit ?? 'lb') || !cells[ex.id]) continue;
    // Autosave can flush before the log reloads. Mark bare weights with
    // their original unit, retaining PR markers, text and extra set slots.
    next[ex.id] = cells[ex.id].map(cell => {
      if (parseCellToSet(cell, 1, unit).weight === undefined) return cell;
      return cell.replace(/(\d)(\s*x)/i, `$1${unit}$2`);
    });
  }
  return { cells: next, entries };
}
