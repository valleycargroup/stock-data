import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { can, vehicleLookupApi, type VehicleFilterOptions } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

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

function Filter({ id, label, value, options, onChange, show = (o) => o }: { id: string; label: string; value: string; options: string[]; onChange: (v: string) => void; show?: (o: string) => string }) {
  return (
    <select id={id} aria-label={label} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}: all</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {show(o)}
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
  const { user } = useAuth();
  useEffect(() => {
    vehicleLookupApi.filterOptions().then(setOptions).catch(() => undefined);
  }, []);
  // Admins search like Darren's Vehicle tab: also the dealer it was sold to, make / model, buyer, seller and FROM
  // (3 characters or more). A rep's list is his own cars, searched by VIN or stock #.
  const wide = !can(user, "vehicles.own_only");
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Input
        placeholder={wide ? "VIN, stock #, dealer, make, model, buyer, seller or FROM" : "Search VIN or stock #"}
        title={wide ? "Dealer, make, model, buyer, seller and FROM need 3 characters or more" : undefined}
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        className={wide ? "w-96" : "w-64"}
      />
      <Filter id="filter-location" label="Location" value={location} options={options.locations} onChange={onLocationChange} show={(o) => locationLabel(bookConfigNow(), o)} />
      <Filter id="filter-channel" label="Channel" value={channel} options={options.channels} onChange={onChannelChange} />
      <Filter id="filter-title" label="Title status" value={titleStatus} options={options.titleStatuses} onChange={onTitleStatusChange} />
    </div>
  );
};

export default VehicleControls;
