// OmegaVault Phase A disposable Conway native peer integration.
package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"time"

	ouroboros "github.com/blinklabs-io/gouroboros"
	"github.com/blinklabs-io/gouroboros/ledger"
	"github.com/blinklabs-io/gouroboros/protocol/blockfetch"
	pc "github.com/blinklabs-io/gouroboros/protocol/common"
	"github.com/blinklabs-io/gouroboros/protocol/txsubmission"
)

const magic = 424242

func emit(v any) {
	if err := json.NewEncoder(os.Stdout).Encode(v); err != nil {
		panic(err)
	}
}
func connect(addr string, extra ...ouroboros.ConnectionOptionFunc) (*ouroboros.Connection, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil || host != "127.0.0.1" {
		return nil, errors.New("disposable IPv4 loopback endpoint required")
	}
	opts := []ouroboros.ConnectionOptionFunc{ouroboros.WithNetworkMagic(magic), ouroboros.WithNodeToNode(true), ouroboros.WithKeepAlive(true)}
	c, err := ouroboros.New(append(opts, extra...)...)
	if err != nil {
		return nil, err
	}
	if err = c.DialTimeout("tcp", addr, 5*time.Second); err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}
func submit(addr, file string) error {
	raw, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	tx, err := ledger.NewTransactionFromCbor(ledger.TxTypeConway, raw)
	if err != nil {
		return err
	}
	id := txsubmission.TxId{EraId: ledger.EraIdConway, TxId: [32]byte(tx.Hash())}
	sent := make(chan struct{}, 1)
	offered := false
	cfg := txsubmission.NewConfig(
		txsubmission.WithRequestTxIdsFunc(func(ctx txsubmission.CallbackContext, blocking bool, ack, req uint16) ([]txsubmission.TxIdAndSize, error) {
			if !offered && req > 0 {
				offered = true
				return []txsubmission.TxIdAndSize{{TxId: id, Size: uint32(len(raw))}}, nil
			}
			if blocking {
				select {
				case <-ctx.DoneChan:
					return nil, errors.New("peer closed")
				case <-time.After(15 * time.Second):
					return nil, errors.New("empty disposable queue")
				}
			}
			return nil, nil
		}),
		txsubmission.WithRequestTxsFunc(func(_ txsubmission.CallbackContext, ids []txsubmission.TxId) ([]txsubmission.TxBody, error) {
			if len(ids) != 1 || ids[0] != id {
				return nil, errors.New("unexpected transaction request")
			}
			select {
			case sent <- struct{}{}:
			default:
			}
			return []txsubmission.TxBody{{EraId: ledger.EraIdConway, TxBody: raw}}, nil
		}))
	c, err := connect(addr, ouroboros.WithTxSubmissionConfig(cfg))
	if err != nil {
		return err
	}
	defer c.Close()
	c.TxSubmission().Client.Init()
	select {
	case <-sent:
		time.Sleep(2 * time.Second)
		emit(map[string]any{"offeredTx": tx.Hash().String(), "bodyRequested": true, "accepted": nil})
		return nil
	case err := <-c.ErrorChan():
		return fmt.Errorf("peer error: %v", err)
	case <-time.After(80 * time.Second):
		return errors.New("peer did not request transaction body")
	}
}
func scan(addr, good, bad string) error {
	done := make(chan struct{}, 1)
	count := 0
	found := false
	badFound := false
	cfg, err := blockfetch.NewConfig(
		blockfetch.WithBlockFunc(func(_ blockfetch.CallbackContext, _ uint, b ledger.Block) error {
			count++
			for _, tx := range b.Transactions() {
				id := tx.Hash().String()
				if id == bad {
					badFound = true
				}
				if id != good {
					continue
				}
				found = true
				outputs := []map[string]any{}
				for _, produced := range tx.Produced() {
					out := produced.Output
					a := out.Address()
					outputs = append(outputs, map[string]any{"address": a.String(), "lovelace": out.Amount().String()})
				}
				emit(map[string]any{"transaction": id, "block": b.Hash().String(), "slot": b.SlotNumber(), "blockNumber": b.BlockNumber(), "valid": tx.IsValid(), "outputs": outputs})
			}
			return nil
		}),
		blockfetch.WithBatchDoneFunc(func(_ blockfetch.CallbackContext) error {
			select {
			case done <- struct{}{}:
			default:
			}
			return nil
		}))
	if err != nil {
		return err
	}
	c, err := connect(addr, ouroboros.WithBlockFetchConfig(cfg))
	if err != nil {
		return err
	}
	defer c.Close()
	start, end, err := c.ChainSync().Client.GetAvailableBlockRange([]pc.Point{pc.NewPointOrigin()})
	if err != nil {
		return err
	}
	if len(end.Hash) == 0 {
		return errors.New("empty chain")
	}
	fmt.Fprintf(os.Stderr, "range %d..%d tip=%s\n", start.Slot, end.Slot, hex.EncodeToString(end.Hash))
	if err = c.BlockFetch().Client.GetBlockRange(start, end); err != nil {
		return err
	}
	select {
	case <-done:
		emit(map[string]any{"blocks": count, "goodFound": found, "badFound": badFound, "tip": hex.EncodeToString(end.Hash), "tipSlot": end.Slot})
		if !found || badFound {
			return errors.New("unexpected inclusion result")
		}
		return nil
	case err := <-c.ErrorChan():
		return fmt.Errorf("peer error: %v", err)
	case <-time.After(60 * time.Second):
		return errors.New("block range timed out")
	}
}
func main() {
	var err error
	if len(os.Args) == 4 && os.Args[1] == "submit" {
		err = submit(os.Args[2], os.Args[3])
	} else if len(os.Args) == 5 && os.Args[1] == "scan" {
		err = scan(os.Args[2], os.Args[3], os.Args[4])
	} else {
		err = errors.New("usage: peer submit 127.0.0.1:PORT TX.cbor | peer scan 127.0.0.1:PORT GOOD_ID BAD_ID")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
