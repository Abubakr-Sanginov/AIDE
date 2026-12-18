import { formatOnSave } from "@/lib/editorSettings";
import { formatView } from "@/features/exthost/cm";
import { viewFor } from "@/features/exthost/views";
import { useTabs } from "@/stores/tabs";

/**
 * Saves a tab. With "format on save" switched on and a formatter available, the document
 * is formatted first — those edits go through the editor and are written by the same save.
 * A missing or failing formatter never blocks the save.
 */
export async function saveTab(id: string): Promise<void> {
  const tab = useTabs.getState().tabs.find((t) => t.id === id);
  if (!tab || !tab.dirty) return;
  if (formatOnSave()) {
    const view = viewFor(tab.path);
    if (view) {
      try {
        await formatView(view, tab.path);
      } catch {
        /* formatting is a convenience; the file is saved as typed */
      }
    }
  }
  await useTabs.getState().save(id);
}
