import { CATEGORIES, type Album } from '@gallery/shared';
import { Input, Select } from '@/components/ui';

export function CategoryOptions() {
  return CATEGORIES.map((category) => (
    <option key={category} value={category}>
      {category}
    </option>
  ));
}

/** The form fields shared by the "New album" and "Edit album" dialogs. */
export function AlbumFields({ album }: { album?: Album }) {
  return (
    <>
      <Input name="title" placeholder="Title" aria-label="Title" defaultValue={album?.title} required maxLength={80} />
      <Select name="category" aria-label="Purpose" defaultValue={album?.category}>
        <CategoryOptions />
      </Select>
      <Select name="visibility" aria-label="Visibility" defaultValue={album?.visibility}>
        <option value="private">Private</option>
        <option value="public">Public</option>
      </Select>
      <label className="flex items-start gap-2 text-sm text-mute">
        <input type="checkbox" name="faces" className="mt-1" defaultChecked={album?.face_grouping} />
        Group photos by face. I have permission from the people in them.
      </label>
    </>
  );
}

export function albumValues(form: HTMLFormElement) {
  const data = new FormData(form);
  return {
    title: data.get('title'),
    category: data.get('category'),
    visibility: data.get('visibility'),
    face_grouping: data.get('faces') === 'on',
  };
}
