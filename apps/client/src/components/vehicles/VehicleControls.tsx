import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { vehicleLookupApi, type VehicleFilterOptions } from "@/lib/api";

interface VehicleControlsProps {
  search: string;
  onSearchChange: (value: string) => void;
  location: string;
  onLocationChange: (value: string) => void;
  channel: string;
  onChannelChange: (value: string) => void;
  titleStatus: string;
  onTitleStatusChange: (value: string) => void;
}

// The filters offer the values actually in the book (GET /api/vehicles/filter-options), so nobody has
// to guess the stored spelling. "All" clears a filter.
const selectClass =
  "h-9 w-44 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function Filter({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <select id={id} aria-label={label} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}: all</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

const VehicleControls = ({
  search,
  onSearchChange,
  location,
  onLocationChange,
  channel,
  onChannelChange,
  titleStatus,
  onTitleStatusChange,
}: VehicleControlsProps) => {
  const [options, setOptions] = useState<VehicleFilterOptions>({ locations: [], channels: [], titleStatuses: [] });
  useEffect(() => {
    vehicleLookupApi.filterOptions().then(setOptions).catch(() => undefined);
  }, []);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Input placeholder="Search VIN or stock #" value={search} onChange={(e) => onSearchChange(e.target.value)} className="w-64" />
      <Filter id="filter-location" label="Location" value={location} options={options.locations} onChange={onLocationChange} />
      <Filter id="filter-channel" label="Channel" value={channel} options={options.channels} onChange={onChannelChange} />
      <Filter id="filter-title" label="Title status" value={titleStatus} options={options.titleStatuses} onChange={onTitleStatusChange} />
    </div>
  );
};

export default VehicleControls;
