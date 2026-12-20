//! Milestone 3: betting (wallet + session key), Hydra tick timeouts, oracle scoring, showdown,
//! Magic Action payout and the claim_payout fallback.
mod common;
use common::*;
use market_holdem::betting::Action::{self, *};

const UNIT: u64 = BUY_IN / 24;

fn start_price(i: usize) -> i64 {
    1_000_000_000 + 7_910 * i as i64
}

fn stranger(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), LAMPORTS_PER_SOL).unwrap();
    k
}

#[test]
fn full_hand_showdown_and_magic_action_payout() {
    let mut env = Env::new(10);
    let feeds = env.to_betting(start_price);
    let t = env.read_table(ER);
    assert_eq!((t.phase, t.betting_round, t.to_act, t.pot), (Phase::Betting, 1, 1, 4 * UNIT));
    assert_eq!(t.crank, env.crank());
    assert!(env.svm.get_account_for(ER, &addr(&env.crank())).is_some(), "crank created on the ER");

    // seat 2 plays through a session key
    let p2 = env.players[2].insecure_clone();
    let (session, token) = env.create_session(&p2, 3600);

    // round 1: s1 bet, s2 call (session), s3 raise, s0 fold, s1 call, s2 call (session)
    env.play(&[Bet]);
    let i = env.act_ix(&session, Call, Some(token));
    env.ok(ER, &session, &[i], "session call");
    env.play(&[Raise, Fold, Call]);
    // a session key of seat 2 cannot act for another seat... (to_act is 2 again, so test with s3 later)
    let i = env.act_ix(&session, Call, Some(token));
    env.ok(ER, &session, &[i], "session call 2");
    let t = env.read_table(ER);
    assert_eq!((t.betting_round, t.to_act, t.folded), (2, 1, 0b0001));
    assert_eq!(t.total_contrib, [UNIT, 3 * UNIT, 3 * UNIT, 3 * UNIT]);

    // round 2: checks around; round 3: s1 check, s2 bet (wallet), s3 call, s1 call
    env.play(&[Check, Check, Check]);
    env.play(&[Check, Bet]);
    // now seat 3 is to act: seat 2's session key and wallet are both refused
    let i = env.act_ix(&session, Call, Some(token));
    assert!(env.send(ER, &session, &[i]).is_err(), "session key acted for another seat");
    let i = env.act_ix(&p2, Call, None);
    assert_err_contains(env.send(ER, &p2, &[i]), "NotYourTurn");
    env.play(&[Call, Call]);
    let t = env.read_table(ER);
    assert_eq!(t.phase, Phase::Showdown);
    assert_eq!(t.pot, 16 * UNIT);
    assert_eq!(t.total_contrib, [UNIT, 5 * UNIT, 5 * UNIT, 5 * UNIT]);
    let p1 = env.players[1].insecure_clone();
    let i = env.act_ix(&p1, Check, None);
    assert!(env.send(ER, &p1, &[i]).is_err(), "acted after showdown");

    // the market moves: seat 2's tokens +10 %, everything else flat
    let h2 = env.read_hand(ER, 2, Some(&p2)).unwrap().tokens;
    let end = move |i: usize| if h2.contains(&(i as u8)) { start_price(i) * 11 / 10 } else { start_price(i) };
    env.set_feeds(end, NOW);

    // settle: stale feeds and a wrong crank are refused
    let settler = stranger(&mut env);
    env.set_feeds(end, NOW - 40);
    let s = env.settle_ix(&settler, &feeds);
    assert_err_contains(env.send(ER, &settler, &[s]), "StalePrice");
    env.set_feeds(end, NOW);
    let mut bad = env.settle_ix(&settler, &feeds);
    bad.accounts[12].pubkey = addr(&Pubkey::new_unique()); // crank
    assert_eq!(pk(&env.settle_ix(&settler, &feeds).accounts[12].pubkey), env.crank());
    assert_err_contains(env.send(ER, &settler, &[bad]), "BadCrank");

    // the vault's action escrow is funded on base (the client bundles this with start_game)
    let top = env.top_up_escrow_ix(&settler, 10_000_000);
    env.ok(BASE, &settler, &[top], "top up escrow");

    let before = env.balances();
    let s = env.settle_ix(&settler, &feeds);
    env.ok(ER, &settler, &[s], "settle");

    // committed + undelegated
    let base_table = env.svm.get_account_for(BASE, &addr(&env.table())).unwrap();
    assert_eq!(base_table.owner, addr(&market_holdem::ID), "table undelegated");
    let t = env.read_table(BASE);
    assert_eq!(t.phase, Phase::Settled);
    assert_eq!(t.winners, 0b0100);
    assert_eq!(t.scores[2], 100_000);
    assert_eq!(t.scores[1], 0);
    for s in 0..MAX_SEATS {
        let h = env.read_hand(BASE, s, None).expect("hand public after showdown");
        assert!(h.revealed);
        assert_eq!(env.svm.get_account_for(BASE, &addr(&env.hand(s))).unwrap().owner, addr(&market_holdem::ID));
    }
    assert!(env.svm.get_account_for(ER, &addr(&env.crank())).map_or(true, |a| a.lamports == 0), "crank cancelled");

    // paid by the Magic Action
    let after = env.balances();
    let expected = [24 * UNIT - UNIT, 19 * UNIT, 19 * UNIT + 16 * UNIT, 19 * UNIT];
    for s in 0..MAX_SEATS {
        assert_eq!(after[s] - before[s], expected[s], "seat {s}");
    }
    assert_eq!(env.vault_balance(), 0);

    // claim_payout is now a no-op
    let c = env.claim_payout_ix();
    env.ok(BASE, &settler, &[c], "claim_payout after payout");
    assert_eq!(env.balances(), after);
}

#[test]
fn hydra_tick_enforces_turn_timeouts() {
    let mut env = Env::new(11);
    env.to_betting(start_price);
    let cranker = stranger(&mut env);
    let opened = env.er_slot();
    let t = env.read_table(ER);
    assert_eq!(t.turn_deadline_slot, opened + 3_000);

    // tick is crank-only
    let direct = env.tick_ix();
    assert!(env.send(ER, &cranker, &[direct]).is_err(), "direct tick accepted");
    // not due yet
    let run = env.crank_run(&cranker);
    assert!(env.send(ER, &cranker, &run).is_err(), "crank ran early");

    // first run: nothing timed out
    env.svm.warp_to_slot(opened + 100);
    let run = env.crank_run(&cranker);
    env.ok(ER, &cranker, &run, "tick 1");
    let t = env.read_table(ER);
    assert_eq!((t.ticks, t.to_act, t.acted), (1, 1, 0));

    // seat 1 times out with nothing to call: auto-check
    env.svm.warp_to_slot(opened + 3_000);
    let run = env.crank_run(&cranker);
    env.ok(ER, &cranker, &run, "tick timeout check");
    let t = env.read_table(ER);
    assert_eq!((t.to_act, t.acted, t.folded), (2, 0b0010, 0));

    // seat 2 bets; seat 3 times out facing a bet: auto-fold
    env.play(&[Bet]);
    let deadline = env.read_table(ER).turn_deadline_slot;
    env.svm.warp_to_slot(deadline + 100);
    let run = env.crank_run(&cranker);
    env.ok(ER, &cranker, &run, "tick timeout fold");
    let t = env.read_table(ER);
    assert_eq!((t.to_act, t.folded), (0, 0b1000));

    // a seat acting before its deadline is untouched by ticks
    let t0 = env.read_table(ER);
    env.svm.warp_to_slot(env.er_slot() + 200);
    let run = env.crank_run(&cranker);
    env.ok(ER, &cranker, &run, "tick no-op");
    let t1 = env.read_table(ER);
    assert_eq!((t1.to_act, t1.folded, t1.pot), (t0.to_act, t0.folded, t0.pot));
    assert_eq!(t1.ticks, t0.ticks + 1);
}

#[test]
fn fold_to_one_and_claim_payout_fallback() {
    let mut env = Env::new(12);
    env.to_betting(start_price);
    let settler = stranger(&mut env);
    let s = env.settle_ix(&settler, &[]); // mid-game: only a void after VOID_AFTER_SECS
    assert_err_contains(env.send(ER, &settler, &[s]), "VoidTooEarly");

    env.play(&[Bet, Fold, Fold, Fold]);
    let t = env.read_table(ER);
    assert_eq!((t.phase, t.winners), (Phase::Showdown, 0b0010));

    let top = env.top_up_escrow_ix(&settler, 10_000_000);
    env.ok(BASE, &settler, &[top], "top up escrow");
    let s = env.settle_ix(&settler, &[]);
    env.ok(ER, &settler, &[s], "settle without feeds (one live seat)");
    let t = env.read_table(BASE);
    assert_eq!((t.phase, t.winners), (Phase::Settled, 0b0010));
    assert_eq!(env.vault_balance(), 0, "Magic Action paid");

    // Simulate a Magic Action that never landed (it is not atomic with the commit): put the
    // escrow back as it was and pay through the permissionless fallback instead.
    env.svm
        .set_account(
            addr(&env.vault()),
            StockAccount { lamports: 4 * BUY_IN, data: vec![], owner: addr(&system_program::ID), executable: false, rent_epoch: 0 },
        )
        .unwrap();
    let before = env.balances();
    let c = env.claim_payout_ix();
    env.ok(BASE, &settler, &[c], "claim_payout");
    let after = env.balances();
    let expected = [23 * UNIT, 22 * UNIT + 5 * UNIT, 23 * UNIT, 23 * UNIT];
    for s in 0..MAX_SEATS {
        assert_eq!(after[s] - before[s], expected[s], "seat {s}");
    }
    assert_eq!(env.vault_balance(), 0);
    let c = env.claim_payout_ix();
    env.ok(BASE, &settler, &[c], "claim_payout twice");
    assert_eq!(env.balances(), after);
}

#[test]
fn claim_payout_rejects_unsettled_and_wrong_accounts() {
    let mut env = Env::new(13);
    env.seat_all();
    let host = env.host.insecure_clone();
    let c = env.claim_payout_ix();
    assert_err_contains(env.send(BASE, &host, &[c]), "NotSettled");
    let mut c = env.claim_payout_ix();
    c.accounts[3].pubkey = addr(&Pubkey::new_unique()); // seat1
    assert!(env.send(BASE, &host, &[c]).is_err());
}

#[allow(dead_code)]
fn _uses(_: Action) {}
