package observatory

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	_ "github.com/mattn/go-sqlite3"
	"net/url"
	"os"
	"path/filepath"
	"time"
)

type Queryer interface {
	Exec(string, ...any) (sql.Result, error)
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
}
type Store struct{ DB *sql.DB }
type Observation struct {
	Kind  string          `json:"kind"`
	ID    string          `json:"id"`
	At    int64           `json:"at"`
	Value json.RawMessage `json:"value"`
}

func OpenStore(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	u := url.URL{Scheme: "file", Path: absolute}
	db, err := sql.Open("sqlite3", u.String()+"?_busy_timeout=5000&_journal_mode=WAL&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	var version int
	if err = db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		db.Close()
		return nil, err
	}
	if version > 1 {
		db.Close()
		return nil, fmt.Errorf("unsupported database version %d", version)
	}
	_, err = db.Exec(`CREATE TABLE IF NOT EXISTS observation(kind TEXT,id TEXT,at INTEGER,value TEXT NOT NULL,PRIMARY KEY(kind,id,at)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS observation_time ON observation(kind,at); PRAGMA user_version=1;`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db}, nil
}
func Put(q Queryer, kind, id string, at int64, value any) error {
	v, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = q.Exec("INSERT OR IGNORE INTO observation VALUES(?,?,?,?)", kind, id, at, string(v))
	return err
}

// Replace is for bounded, mutable snapshots whose payload already contains their history.
// Call it inside a transaction so a failed insert cannot remove the previous snapshot.
func Replace(q Queryer, kind, id string, at int64, value any) error {
	if at <= 0 {
		return errors.New("invalid replacement timestamp")
	}
	v, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if _, err = q.Exec("DELETE FROM observation WHERE kind=? AND id=?", kind, id); err != nil {
		return err
	}
	_, err = q.Exec("INSERT INTO observation VALUES(?,?,?,?)", kind, id, at, string(v))
	return err
}
func Latest[T any](q Queryer, kind, id string, end int64) (*Timed[T], error) {
	var at int64
	var raw string
	err := q.QueryRow("SELECT at,value FROM observation WHERE kind=? AND id=? AND at<=? ORDER BY at DESC LIMIT 1", kind, id, end).Scan(&at, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var v T
	if err = json.Unmarshal([]byte(raw), &v); err != nil {
		return nil, fmt.Errorf("decode %s/%s: %w", kind, id, err)
	}
	return &Timed[T]{at, v}, nil
}
func latestValue[T any](q Queryer, kind, id string, end int64) (T, error) {
	r, e := Latest[T](q, kind, id, end)
	if r != nil {
		return r.Value, e
	}
	var zero T
	return zero, e
}
func (s *Store) Transaction(fn func(Queryer) error) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}
func (s *Store) Lease(owner string, now int64) error {
	return s.Transaction(func(q Queryer) error {
		old, err := Latest[string](q, "lease", "worker", now)
		if err != nil {
			return err
		}
		if old != nil && old.Value != owner && now-old.At < 30000 {
			return errors.New("another worker holds the database lease")
		}
		return Put(q, "lease", "worker", now, owner)
	})
}
func (s *Store) Release(owner string) error {
	v, _ := json.Marshal(owner)
	_, err := s.DB.Exec("DELETE FROM observation WHERE kind='lease' AND id='worker' AND value=?", string(v))
	return err
}
func (s *Store) Prune(now int64) error {
	return s.Transaction(func(q Queryer) error {
		_, err := q.Exec("DELETE FROM observation WHERE kind IN ('lease','health','feed','bars','price-ranges','btc-rallies','rtm-caps','rtm-daily','rtm-weekly','rtm-volume-profile') AND at<?", now-7*Day)
		if err != nil {
			return err
		}
		_, err = q.Exec("DELETE FROM observation WHERE kind IN ('quote','position','story','project') AND at<?", now-90*Day)
		return err
	})
}
func Outcome(q Queryer, s Signal, now int64) (*float64, error) {
	target := s.Issued + 4*Hour
	if now < target {
		return nil, nil
	}
	first, last, err := quoteEndpoints(q, s.ID, s.Issued, target)
	if err != nil {
		return nil, err
	}
	if freshSpread(first, s.Issued) == nil || freshSpread(last, target) == nil {
		return nil, nil
	}
	return ptr(100 * ((last.Value.Bid+last.Value.Ask)/(first.Value.Bid+first.Value.Ask) - 1)), nil
}

func quoteEndpoints(q Queryer, id string, start, end int64) (*Timed[Quote], *Timed[Quote], error) {
	first, err := Latest[Quote](q, "quote", id, start)
	if err != nil {
		return nil, nil, err
	}
	last, err := Latest[Quote](q, "quote", id, end)
	return first, last, err
}

func nowMillis() int64 { return time.Now().UnixMilli() }
