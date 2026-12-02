package tfl

import "strings"

type lineStyle struct {
	Color     string
	TextColor string
}

var lineStyles = map[string]lineStyle{
	"bakerloo":           {Color: "#B36305", TextColor: "#FFFFFF"},
	"central":            {Color: "#E32017", TextColor: "#FFFFFF"},
	"circle":             {Color: "#FFD300", TextColor: "#111827"},
	"district":           {Color: "#00782A", TextColor: "#FFFFFF"},
	"hammersmith-city":   {Color: "#F3A9BB", TextColor: "#111827"},
	"jubilee":            {Color: "#A0A5A9", TextColor: "#FFFFFF"},
	"metropolitan":       {Color: "#9B0056", TextColor: "#FFFFFF"},
	"northern":           {Color: "#000000", TextColor: "#FFFFFF"},
	"piccadilly":         {Color: "#003688", TextColor: "#FFFFFF"},
	"victoria":           {Color: "#0098D4", TextColor: "#FFFFFF"},
	"waterloo-city":      {Color: "#95CDBA", TextColor: "#111827"},
	"elizabeth":          {Color: "#6950A1", TextColor: "#FFFFFF"},
	"dlr":                {Color: "#00A4A7", TextColor: "#FFFFFF"},
	"tram":               {Color: "#84B817", TextColor: "#FFFFFF"},
	"london-overground":  {Color: "#EE7C0E", TextColor: "#FFFFFF"},
	"liberty":            {Color: "#61686B", TextColor: "#FFFFFF"},
	"lioness":            {Color: "#FFA600", TextColor: "#111827"},
	"mildmay":            {Color: "#006FE6", TextColor: "#FFFFFF"},
	"suffragette":        {Color: "#18A95D", TextColor: "#FFFFFF"},
	"weaver":             {Color: "#9B0058", TextColor: "#FFFFFF"},
	"windrush":           {Color: "#DC241F", TextColor: "#FFFFFF"},
}

func StyleForLine(lineID, mode string) (color string, textColor string) {
	if st, ok := lineStyles[strings.ToLower(lineID)]; ok {
		return st.Color, st.TextColor
	}
	switch mode {
	case "elizabeth-line":
		return "#6950A1", "#FFFFFF"
	case "dlr":
		return "#00A4A7", "#FFFFFF"
	case "overground":
		return "#EE7C0E", "#FFFFFF"
	default:
		return "#475569", "#FFFFFF"
	}
}
