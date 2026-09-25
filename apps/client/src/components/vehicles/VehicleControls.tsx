import { Input } from "@/components/ui/input";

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

// location/channel/title_status are plain text columns in the schema (no
// CHECK enum like cost_type/commission_type have), so these are free-text
// filters rather than a Select with a fabricated option list.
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
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Input
        placeholder="Search VIN or stock #"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        className="w-64"
      />
      <Input
        placeholder="Location"
        value={location}
        onChange={(e) => onLocationChange(e.target.value)}
        className="w-40"
      />
      <Input
        placeholder="Channel"
        value={channel}
        onChange={(e) => onChannelChange(e.target.value)}
        className="w-40"
      />
      <Input
        placeholder="Title status"
        value={titleStatus}
        onChange={(e) => onTitleStatusChange(e.target.value)}
        className="w-40"
      />
    </div>
  );
};

export default VehicleControls;
