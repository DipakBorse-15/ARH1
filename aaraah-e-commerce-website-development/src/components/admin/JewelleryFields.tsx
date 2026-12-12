import { type Specs, specKeys, specLabels, types } from "@/lib/jewellery";
export function JewelleryFields({ value, onChange }: { value: Specs; onChange: (next: Specs) => void }) {
  return (
    <fieldset className="col-span-full grid gap-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <legend className="px-2 font-serif text-lg text-rose-950">Jewellery details</legend>
      {specKeys.map((key) => {
        const choices = key === "jewellery_type" ? types : key === "adjustable" ? ["Yes", "No"] : null;
        const numeric = key === "length_cm" || key === "weight_g";
        const props = {
          className: "mt-1 block w-full rounded-lg border border-stone-300 bg-white p-2 text-sm font-normal",
          value: value[key] || "",
          required: key === "jewellery_type",
          onChange: (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) =>
            onChange({ ...value, [key]: e.target.value }),
        };
        return (
          <label key={key} className="text-xs font-medium text-stone-700">
            {specLabels[key]}
            {props.required ? " *" : ""}
            {choices ? (
              <select {...props}>
                <option value="">Select</option>
                {choices.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            ) : (
              <input {...props} type={numeric ? "number" : "text"} min={numeric ? 0 : undefined} step="any" />
            )}
          </label>
        );
      })}
    </fieldset>
  );
}
