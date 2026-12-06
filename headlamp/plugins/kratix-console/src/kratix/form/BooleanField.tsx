import { Box, Checkbox, FormControlLabel, FormHelperText } from '@mui/material';

export interface BooleanFieldProps {
  name: string;
  label: string;
  value: boolean;
  onChange: (name: string, value: boolean) => void;
  helperText?: string;
}

/** A checkbox with a label and optional help text. */
export default function BooleanField({
  name,
  label,
  value,
  onChange,
  helperText,
}: BooleanFieldProps) {
  return (
    <Box>
      <FormControlLabel
        label={label}
        control={
          <Checkbox
            name={name}
            checked={value}
            onChange={event => onChange(name, event.target.checked)}
          />
        }
      />
      {helperText && <FormHelperText sx={{ mt: -1, ml: 4 }}>{helperText}</FormHelperText>}
    </Box>
  );
}
