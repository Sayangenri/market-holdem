//! Market run: a minimum hand length so prices have time to move before showdown.
mod common;
use common::*;
use market_holdem::betting::Action::*;

fn start_price(i: usize) -> i64 {
    1_000_000_000 + 7_910 * i as i64
}

/// Token i moved by i × 0.1 % — later tokens did better.
fn end_price(i: usize) -> i64 {
    start_price(i) + start_price(i) / 1_000 * i as i64
}

fn stranger(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), LAMPORTS_PER_SOL).unwrap();
    k
}

fn check_around(env: &mut Env) {
    for _ in 0..3 {
        env.play(&[Check, Check, Check, Check]);
    }
}

#[test]
fn market_run_holds_showdown_until_the_minimum_length() {
    let mut env = Env::new(30);
    env.market_secs = 120;
    let feeds = env.to_betting(start_price);
    let t = env.read_table(ER);
    assert_eq!((t.market_secs, t.showdown_at), (120, NOW + 120));

    check_around(&mut env);
    let t = env.read_table(ER);
    assert_eq!((t.phase, t.to_act), (Phase::MarketRun, u8::MAX), "betting over, market still running");

    let settler = stranger(&mut env);
    let s = env.settle_ix(&settler, &feeds);
    assert_err_contains(env.send(ER, &settler, &[s]), "MarketRunning");

    // a tick before showdown_at leaves the market running
    let cranker = stranger(&mut env);
    env.svm.warp_to_slot(env.er_slot() + 100);
    let run = env.crank_run(&cranker);
    env.ok(ER, &cranker, &run, "tick during market run");
    assert_eq!(env.read_table(ER).phase, Phase::MarketRun);

    // time's up: the next tick moves to showdown
    let now = env.advance_time(120);
    env.set_feeds(end_price, now - 1);
    env.svm.warp_to_slot(env.er_slot() + 100);
    let run = env.crank_run(&cranker);
    env.ok(ER, &cranker, &run, "tick ends market run");
    assert_eq!(env.read_table(ER).phase, Phase::Showdown);

    let top = env.top_up_escrow_ix(&settler, 10_000_000);
    env.ok(BASE, &settler, &[top], "top up escrow");
    let s = env.settle_ix(&settler, &feeds);
    env.ok(ER, &settler, &[s], "settle after market run");
    let t = env.read_table(BASE);
    assert_eq!(t.phase, Phase::Settled);
    assert!(t.scores.iter().any(|s| *s != 0), "end prices moved: {:?}", t.scores);
    assert_eq!(env.vault_balance(), 0, "Magic Action paid");
}

#[test]
fn expired_market_run_settles_without_a_tick() {
    let mut env = Env::new(31);
    env.market_secs = 60;
    let feeds = env.to_betting(start_price);
    check_around(&mut env);
    assert_eq!(env.read_table(ER).phase, Phase::MarketRun);

    let now = env.advance_time(61);
    env.set_feeds(end_price, now - 1);
    let settler = stranger(&mut env);
    let top = env.top_up_escrow_ix(&settler, 10_000_000);
    env.ok(BASE, &settler, &[top], "top up escrow");
    let s = env.settle_ix(&settler, &feeds);
    env.ok(ER, &settler, &[s], "settle straight from an expired market run");
    assert_eq!(env.read_table(BASE).phase, Phase::Settled);
}

#[test]
fn fold_to_one_skips_the_market_run() {
    let mut env = Env::new(32);
    env.market_secs = 600;
    env.to_betting(start_price);
    env.play(&[Bet, Fold, Fold, Fold]);
    let t = env.read_table(ER);
    assert_eq!((t.phase, t.winners), (Phase::Showdown, 0b0010));
}

#[test]
fn market_secs_is_capped() {
    let mut env = Env::new(33);
    env.market_secs = 30 * 60 + 1;
    let host = env.host.insecure_clone();
    let c = env.create_ix();
    assert_err_contains(env.send(BASE, &host, &[c]), "BadMarketSecs");
    env.market_secs = 30 * 60;
    let c = env.create_ix();
    env.ok(BASE, &host, &[c], "30-minute hand allowed");
}
