import { useState } from 'react';
import { toast } from 'sonner';
import { Edit3, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../../lib/api-client';
import { confirmAction } from '../../lib/confirm-dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import type { SavedReply } from './TicketWorkspace';

interface Props {
  replies: SavedReply[];
  getToken: () => Promise<string | null>;
  onSaved: (replies: SavedReply[]) => void;
}

export function SavedRepliesManager({ replies, getToken, onSaved }: Props) {
  const [editing, setEditing] = useState<SavedReply | null>(null);
  const [saving, setSaving] = useState(false);

  const persist = async (next: SavedReply[]) => {
    setSaving(true);
    try {
      const token = await getToken();
      const saved = await api('/care/saved-replies', { method: 'PUT', token, body: { replies: next } });
      onSaved(Array.isArray(saved) ? saved : next);
      return true;
    } catch (e: any) {
      toast.error(e.message || 'Could not save replies');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveEditing = async () => {
    if (!editing) return;
    if (!editing.title.trim() || !editing.body.trim()) { toast.error('Add a title and the reply text'); return; }
    const exists = replies.some((r) => r.id === editing.id);
    const next = exists ? replies.map((r) => (r.id === editing.id ? editing : r)) : [...replies, editing];
    if (await persist(next)) { setEditing(null); toast.success('Saved reply updated'); }
  };

  const remove = async (r: SavedReply) => {
    if (!(await confirmAction(`Delete the saved reply "${r.title}"?`))) return;
    if (await persist(replies.filter((x) => x.id !== r.id))) toast.success('Deleted');
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Saved replies</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">Shared by all support agents. Use {'{name}'}, {'{email}'} and {'{company}'} — they're filled in from the ticket.</p>
          </div>
          <Button size="sm" onClick={() => setEditing({ id: crypto.randomUUID(), title: '', body: '' })}><Plus className="mr-1 h-4 w-4" />New reply</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {editing && (
          <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
            <div className="space-y-1.5">
              <Label htmlFor="sr-title">Title</Label>
              <Input id="sr-title" value={editing.title} maxLength={80} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="e.g. How to approve leave" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sr-body">Reply</Label>
              <Textarea id="sr-body" rows={7} value={editing.body} maxLength={4000} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
              <Button size="sm" onClick={saveEditing} disabled={saving}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save</Button>
            </div>
          </div>
        )}
        {replies.length === 0 && !editing && <p className="py-8 text-center text-sm text-muted-foreground">No saved replies yet.</p>}
        {replies.map((r) => (
          <div key={r.id} className="flex items-start gap-3 rounded-lg border p-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{r.title}</p>
              <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{r.body}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="outline" aria-label={`Edit ${r.title}`} onClick={() => setEditing({ ...r })}><Edit3 className="h-3.5 w-3.5" /></Button>
              <Button size="sm" variant="outline" aria-label={`Delete ${r.title}`} className="text-red-600" onClick={() => remove(r)}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
