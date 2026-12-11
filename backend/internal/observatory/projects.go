package observatory

import (
	"context"
	"errors"
	"net/url"
	"regexp"
	"strings"
)

type ProjectSource struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}
type ProjectProfile struct {
	Name        string         `json:"name"`
	Description string         `json:"description,omitempty"`
	Logo        *string        `json:"logo"`
	Type        string         `json:"type,omitempty"`
	Website     string         `json:"website,omitempty"`
	SourceCode  string         `json:"sourceCode,omitempty"`
	Whitepaper  string         `json:"whitepaper,omitempty"`
	Forum       string         `json:"forum,omitempty"`
	Reddit      string         `json:"reddit,omitempty"`
	Source      *ProjectSource `json:"source,omitempty"`
}
type MarketProject struct {
	Pair    string          `json:"pair"`
	Profile *ProjectProfile `json:"profile"`
}

func projectLink(value any, hosts ...string) string {
	candidates := list(value)
	if candidates == nil {
		candidates = []any{value}
	}
	for _, v := range candidates {
		u, e := url.Parse(str(v))
		if e != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
			continue
		}
		if len(hosts) > 0 {
			ok := false
			for _, h := range hosts {
				if u.Hostname() == h {
					ok = true
				}
			}
			if !ok {
				continue
			}
		}
		return u.String()
	}
	return ""
}

var projectID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)
var htmlTags = regexp.MustCompile(`<[^>]*>`)

func ParseProject(raw obj, id, symbol, source string) (ProjectProfile, error) {
	name := strings.TrimSpace(str(raw["name"]))
	actual := str(raw["symbol"])
	if source == "CoinGecko" {
		actual = strings.ToUpper(actual)
	}
	if raw["id"] != id || canonical(actual) != symbol || name == "" {
		return ProjectProfile{}, errors.New("project does not match the Kraken market")
	}
	links := object(raw["links"])
	out := ProjectProfile{Name: name}
	logo := ""
	if source == "CoinPaprika" {
		if raw["type"] != "coin" && raw["type"] != "token" {
			return out, errors.New("invalid project type")
		}
		out.Type = str(raw["type"])
		out.Description = strings.TrimSpace(str(raw["description"]))
		out.Website = projectLink(links["website"])
		out.SourceCode = projectLink(links["source_code"])
		out.Whitepaper = projectLink(object(raw["whitepaper"])["link"])
		out.Reddit = projectLink(links["reddit"], "www.reddit.com", "reddit.com")
		logo = projectLink(raw["logo"], "static.coinpaprika.com")
		out.Source = &ProjectSource{source, "https://coinpaprika.com/coin/" + id + "/"}
	} else {
		out.Description = strings.TrimSpace(htmlTags.ReplaceAllString(str(object(raw["description"])["en"]), ""))
		if raw["asset_platform_id"] == nil {
			out.Type = "coin"
		} else if _, ok := raw["asset_platform_id"].(string); ok {
			out.Type = "token"
		}
		out.Website = projectLink(links["homepage"])
		out.SourceCode = projectLink(object(links["repos_url"])["github"])
		out.Whitepaper = projectLink(links["whitepaper"])
		out.Forum = projectLink(links["official_forum_url"])
		out.Reddit = projectLink(links["subreddit_url"], "www.reddit.com", "reddit.com")
		img := object(raw["image"])
		logo = projectLink([]any{img["small"], img["thumb"]}, "coin-images.coingecko.com", "assets.coingecko.com")
		out.Source = &ProjectSource{source, "https://www.coingecko.com/en/coins/" + id}
	}
	if logo != "" {
		out.Logo = &logo
	}
	return out, nil
}
func mapProjectIDs(rows []any, gecko bool) map[string]string {
	ids := map[string]string{}
	ambiguous := map[string]bool{}
	for _, row := range rows {
		m := object(row)
		symbol, id := "", ""
		if gecko {
			if m["target"] != "USD" || object(m["market"])["identifier"] != "kraken" {
				continue
			}
			symbol = str(m["base"])
			id = str(m["coin_id"])
		} else {
			if m["category"] != "Spot" || m["quote_currency_id"] != "usd-us-dollars" {
				continue
			}
			parts := strings.Split(str(m["pair"]), "/")
			if len(parts) != 2 || parts[1] != "USD" {
				continue
			}
			symbol = parts[0]
			id = str(m["base_currency_id"])
		}
		if !symbolPattern.MatchString(symbol) || !projectID.MatchString(id) {
			continue
		}
		symbol = canonical(symbol)
		if old := ids[symbol]; old != "" && old != id {
			ambiguous[symbol] = true
		}
		ids[symbol] = id
	}
	for s := range ambiguous {
		delete(ids, s)
	}
	return ids
}
func (p *PublicMarket) Projects(ctx context.Context, assets []Asset) (map[string]ProjectProfile, error) {
	pending := map[string]bool{}
	for _, a := range assets {
		pending[a.ID] = true
	}
	out := map[string]ProjectProfile{}
	var firstError error
	collect := func(ids map[string]string, source, base string) {
		for symbol := range pending {
			id := ids[symbol]
			if id == "" {
				continue
			}
			var raw obj
			path := base + "coins/" + id
			if source == "CoinGecko" {
				path += "?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false"
			}
			if e := p.json(ctx, path, &raw); e != nil {
				if firstError == nil {
					firstError = e
				}
				continue
			}
			profile, e := ParseProject(raw, id, symbol, source)
			if e != nil {
				if firstError == nil {
					firstError = e
				}
				continue
			}
			out[symbol] = profile
			delete(pending, symbol)
		}
	}
	var rows []any
	if e := p.json(ctx, "https://api.coinpaprika.com/v1/exchanges/kraken/markets", &rows); e != nil {
		firstError = e
	} else {
		ids := mapProjectIDs(rows, false)
		if len(ids) == 0 {
			firstError = errors.New("no matching Kraken USD projects")
		}
		collect(ids, "CoinPaprika", "https://api.coinpaprika.com/v1/")
	}
	for page := 1; len(pending) > 0 && page <= 12; page++ {
		var raw obj
		address := "https://api.coingecko.com/api/v3/exchanges/kraken/tickers?page=" + itoa(page)
		if e := p.json(ctx, address, &raw); e != nil {
			if firstError == nil {
				firstError = e
			}
			break
		}
		rows := list(raw["tickers"])
		collect(mapProjectIDs(rows, true), "CoinGecko", "https://api.coingecko.com/api/v3/")
		if len(rows) < 100 {
			break
		}
	}
	if len(pending) > 0 && firstError != nil {
		return out, firstError
	}
	return out, nil
}
