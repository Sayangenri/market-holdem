#![allow(dead_code, unused_imports)]
//! Shared MagicSVM harness for the market_holdem tests.
//!
//! Follows magicblock-engine-examples `private-counter` / `rewards-delegated-vrf` MagicSVM tests.
//! Build the program first: `anchor build --ignore-keys` (repo root), then `cargo +stable test`.
pub use {
    anchor_lang::{prelude::Pubkey, system_program, AccountDeserialize, InstructionData, ToAccountMetas},
    ephemeral_rollups_sdk::{
        access_control::structs::EphemeralPermission,
        consts::{DELEGATION_PROGRAM_ID, EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
        pda::{
            delegate_buffer_pda_from_delegated_account_and_owner_program,
            delegation_metadata_pda_from_delegated_account, delegation_record_pda_from_delegated_account,
        },
            vrf::consts::{DEFAULT_EPHEMERAL_QUEUE, VRF_PROGRAM_ID},
        dlp_api::discriminator::DlpDiscriminator,
        pda::{ephemeral_balance_pda_from_payer, magic_fee_vault_pda_from_validator},
    },
    market_holdem::betting::Action,
    session_keys::SessionTokenV2,
    magicsvm::{MagicSVM, TransactionTarget},
    market_holdem::{
        accounts, hand_pda, instruction, oracle::{FEED_DISCRIMINATOR, ORACLE_PROGRAM_ID},
        state::{Hand, Phase, Table, BUY_IN_UNITS, MAX_SEATS},
        table_pda, tokens::TOKENS, vault_pda,
    },
    solana_account::Account as StockAccount,
    solana_address::Address,
    solana_clock::Clock,
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_signer::Signer,
    solana_transaction::Transaction,
    std::path::PathBuf,
};

pub const BASE: TransactionTarget = TransactionTarget::Base;
pub const ER: TransactionTarget = TransactionTarget::Ephemeral;
pub const BUY_IN: u64 = 240_000_000; // 0.24 SOL → 10M-lamport units
pub const NOW: i64 = 1_800_000_000;
/// Circle's devnet USDC mint (developers.circle.com/stablecoins/usdc-contract-addresses). The tests
/// write a fake mint account at this address with a test mint authority.
pub const USDC_DEVNET: Pubkey = Pubkey::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
/// A test CHIP mint (the devnet one is created by `scripts/usdc-setup.ts`).
pub const CHIP_TEST_MINT: Pubkey = Pubkey::from_str_const("9TsJcEBW75c2aZAtYQuTYj6wjEVExRJoHeikwBUUjFki");
pub const BPF_LOADER_UPGRADEABLE: Pubkey = Pubkey::from_str_const("BPFLoaderUpgradeab1e11111111111111111111111");
pub const SLOT_HASHES: Pubkey = Pubkey::from_str_const("SysvarS1otHashes111111111111111111111111111");

// ---------------------------------------------------------------- plumbing

pub fn addr(p: &Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
pub fn pk(a: &Address) -> Pubkey {
    Pubkey::new_from_array(a.to_bytes())
}
pub fn kp_pk(k: &Keypair) -> Pubkey {
    pk(&k.pubkey())
}

pub fn ix(data: impl InstructionData, accs: impl ToAccountMetas, extra: Vec<AccountMeta>) -> Instruction {
    let mut accounts: Vec<AccountMeta> = accs
        .to_account_metas(None)
        .into_iter()
        .map(|m| AccountMeta { pubkey: addr(&m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable })
        .collect();
    accounts.extend(extra);
    Instruction { program_id: addr(&market_holdem::ID), accounts, data: data.data() }
}

pub struct Env {
    pub svm: MagicSVM,
    /// Upgrade authority (written into a fake ProgramData account) and config admin.
    pub admin: Keypair,
    pub host: Keypair,
    pub players: Vec<Keypair>, // seat order; players[0] = host clone
    pub table_id: u64,
    /// Minimum hand length passed to create_table (0 = showdown as soon as betting ends).
    pub market_secs: u32,
}

impl Env {
    /// A fresh SVM with the program and its config (admin = `env.admin`, no commission, the
    /// SVM's validator as the only allowed ER validator).
    pub fn new(table_id: u64) -> Self {
        let mut env = Self::bare(table_id);
        let admin = env.admin.insecure_clone();
        let i = env.init_config_ix(&admin, env.config_args());
        env.ok(BASE, &admin, &[i], "init_config");
        env
    }

    /// `new` without `init_config`.
    pub fn bare(table_id: u64) -> Self {
        let mut svm = MagicSVM::new();
        let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../target/deploy/market_holdem.so");
        svm.add_program_from_file(addr(&market_holdem::ID), &so)
            .unwrap_or_else(|e| panic!("load {}: {e} — run `anchor build --ignore-keys` first", so.display()));
        let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        svm.add_program_from_file(hydra_api::ephemeral::ID, fixtures.join("hydra_ephemeral.so")).unwrap();
        svm.add_program_from_file(addr(&session_keys::ID), fixtures.join("session-keys.so")).unwrap();
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = NOW;
        svm.set_sysvar(&clock);
        let host = Keypair::new();
        let mut players = vec![host.insecure_clone()];
        for _ in 1..MAX_SEATS {
            players.push(Keypair::new());
        }
        for p in &players {
            svm.airdrop(&p.pubkey(), 5 * LAMPORTS_PER_SOL).unwrap();
        }
        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 5 * LAMPORTS_PER_SOL).unwrap();
        // the upgradeable loader's ProgramData for our program, naming `admin` as upgrade
        // authority: u32 tag 3, u64 slot, Some(authority)
        let mut pd = vec![3u8, 0, 0, 0];
        pd.extend_from_slice(&0u64.to_le_bytes());
        pd.push(1);
        pd.extend_from_slice(admin.pubkey().as_ref());
        svm.set_account(
            addr(&program_data_pda()),
            StockAccount { lamports: 10_000_000, data: pd, owner: addr(&BPF_LOADER_UPGRADEABLE), executable: false, rent_epoch: 0 },
        )
        .unwrap();
        Self { svm, admin, host, players, table_id, market_secs: 0 }
    }

    pub fn config_args(&self) -> market_holdem::config::ConfigArgs {
        market_holdem::config::ConfigArgs {
            admin: kp_pk(&self.admin),
            token_mint: USDC_DEVNET,
            min_token_buy_in: 24,
            max_token_buy_in: 1_000_000_000_000,
            rake_bps: 0,
            rake_cap: 0,
            treasury: Pubkey::default(),
            validator: pk(&self.svm.validator_identity()),
            chip_mint: CHIP_TEST_MINT,
        }
    }

    pub fn config(&self) -> Pubkey {
        config_pda()
    }

    pub fn read_config(&self) -> market_holdem::config::Config {
        let a = self.svm.get_account_for(BASE, &addr(&config_pda())).expect("config");
        market_holdem::config::Config::try_deserialize(&mut &a.data[..]).unwrap()
    }

    pub fn init_config_ix(&self, authority: &Keypair, args: market_holdem::config::ConfigArgs) -> Instruction {
        ix(
            instruction::InitConfig { args },
            accounts::InitConfig {
                authority: kp_pk(authority),
                config: config_pda(),
                program_data: program_data_pda(),
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    pub fn set_config_ix(&self, admin: &Keypair, args: market_holdem::config::ConfigArgs) -> Instruction {
        ix(instruction::SetConfig { args }, accounts::AdminConfig { admin: kp_pk(admin), config: config_pda() }, vec![])
    }

    pub fn set_paused_ix(&self, admin: &Keypair, paused: bool) -> Instruction {
        ix(instruction::SetPaused { paused }, accounts::AdminConfig { admin: kp_pk(admin), config: config_pda() }, vec![])
    }

    pub fn send(&mut self, target: TransactionTarget, signer: &Keypair, ixs: &[Instruction]) -> Result<(), String> {
        let tx = Transaction::new(
            &[signer],
            Message::new(ixs, Some(&signer.pubkey())),
            self.svm.latest_blockhash_for(target),
        );
        let res = self.svm.send_transaction_to(target, tx);
        self.svm.expire_blockhash_for(target);
        res.map(|_| ()).map_err(|f| format!("{:?}\n{}", f.err, f.meta.logs.join("\n")))
    }

    pub fn ok(&mut self, target: TransactionTarget, signer: &Keypair, ixs: &[Instruction], label: &str) {
        if let Err(e) = self.send(target, signer, ixs) {
            panic!("{label} failed on {target:?}: {e}");
        }
    }

    pub fn table(&self) -> Pubkey {
        table_pda(self.table_id).0
    }
    pub fn vault(&self) -> Pubkey {
        vault_pda(&self.table()).0
    }
    pub fn hand(&self, seat: usize) -> Pubkey {
        hand_pda(&self.table(), &kp_pk(&self.players[seat])).0
    }

    pub fn read_table(&self, target: TransactionTarget) -> Table {
        let a = self.svm.get_account_for(target, &addr(&self.table())).expect("table");
        Table::try_deserialize(&mut &a.data[..]).unwrap()
    }
    /// Read a hand as `viewer` (None = anonymous).
    pub fn read_hand(&mut self, target: TransactionTarget, seat: usize, viewer: Option<&Keypair>) -> Option<Hand> {
        self.svm.set_authorized_user(viewer.map(|k| k.pubkey()));
        let a = self.svm.get_account_for(target, &addr(&self.hand(seat)));
        self.svm.set_authorized_user(None);
        a.map(|a| Hand::try_deserialize(&mut &a.data[..]).unwrap())
    }

    // ---- instructions

    pub fn create_ix(&self) -> Instruction {
        ix(
            instruction::CreateTable { table_id: self.table_id, buy_in: BUY_IN, market_secs: self.market_secs },
            accounts::CreateTable {
                host: kp_pk(&self.host),
                config: config_pda(),
                table: self.table(),
                vault: self.vault(),
                hand: self.hand(0),
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    pub fn join_ix(&self, player: &Keypair) -> Instruction {
        ix(
            instruction::JoinTable {},
            accounts::JoinTable {
                player: kp_pk(player),
                config: config_pda(),
                table: self.table(),
                vault: self.vault(),
                hand: hand_pda(&self.table(), &kp_pk(player)).0,
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    pub fn seat_all(&mut self) {
        let create = self.create_ix();
        let host = self.host.insecure_clone();
        self.ok(BASE, &host, &[create], "create_table");
        for s in 1..MAX_SEATS {
            let p = self.players[s].insecure_clone();
            let j = self.join_ix(&p);
            self.ok(BASE, &p, &[j], "join_table");
        }
    }

    pub fn validator_meta(&self) -> AccountMeta {
        AccountMeta::new_readonly(self.svm.validator_identity(), false)
    }

    pub fn delegate_hand_ix(&self, seat: usize, payer: &Keypair) -> Instruction {
        let hand = self.hand(seat);
        ix(
            instruction::DelegateHand { seat: seat as u8 },
            accounts::DelegateHand {
                payer: kp_pk(payer),
                config: config_pda(),
                table: self.table(),
                buffer_hand: delegate_buffer_pda_from_delegated_account_and_owner_program(&hand, &market_holdem::ID),
                delegation_record_hand: delegation_record_pda_from_delegated_account(&hand),
                delegation_metadata_hand: delegation_metadata_pda_from_delegated_account(&hand),
                hand,
                owner_program: market_holdem::ID,
                delegation_program: DELEGATION_PROGRAM_ID,
                system_program: system_program::ID,
            },
            vec![self.validator_meta()],
        )
    }

    pub fn start_ix(&self, payer: &Keypair) -> Instruction {
        let table = self.table();
        ix(
            instruction::StartGame { table_id: self.table_id },
            accounts::StartGame {
                payer: kp_pk(payer),
                config: config_pda(),
                buffer_table: delegate_buffer_pda_from_delegated_account_and_owner_program(&table, &market_holdem::ID),
                delegation_record_table: delegation_record_pda_from_delegated_account(&table),
                delegation_metadata_table: delegation_metadata_pda_from_delegated_account(&table),
                table,
                hand0: self.hand(0),
                hand1: self.hand(1),
                hand2: self.hand(2),
                hand3: self.hand(3),
                owner_program: market_holdem::ID,
                delegation_program: DELEGATION_PROGRAM_ID,
                system_program: system_program::ID,
            },
            vec![self.validator_meta()],
        )
    }

    pub fn deal_ix(&self, payer: &Keypair, client_seed: u8) -> Instruction {
        let perm = |s| EphemeralPermission::find_pda(&self.hand(s)).0;
        ix(
            instruction::Deal { client_seed },
            accounts::Deal {
                payer: kp_pk(payer),
                table: self.table(),
                hand0: self.hand(0),
                hand1: self.hand(1),
                hand2: self.hand(2),
                hand3: self.hand(3),
                permission0: perm(0),
                permission1: perm(1),
                permission2: perm(2),
                permission3: perm(3),
                permission_program: PERMISSION_PROGRAM_ID,
                ephemeral_vault: EPHEMERAL_VAULT_ID,
                magic_program: MAGIC_PROGRAM_ID,
                oracle_queue: DEFAULT_EPHEMERAL_QUEUE,
                program_identity: market_holdem_program_identity(),
                vrf_program: VRF_PROGRAM_ID,
                slot_hashes: SLOT_HASHES,
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    pub fn open_betting_ix(&self, payer: &Keypair, feeds: &[Pubkey]) -> Instruction {
        ix(
            instruction::OpenBetting {},
            accounts::OpenBetting {
                payer: kp_pk(payer),
                table: self.table(),
                crank: self.crank(),
                ephemeral_vault: EPHEMERAL_VAULT_ID,
                magic_program: MAGIC_PROGRAM_ID,
                hydra_program: pk(&hydra_api::ephemeral::ID),
            },
            feeds.iter().map(|f| AccountMeta::new_readonly(addr(f), false)).collect(),
        )
    }

    /// Put a mock `PriceUpdateV3` for every token on the base ledger (MagicSVM syncs read-only
    /// accounts into ephemeral transactions, like the ER clones the oracle's feeds).
    pub fn set_feeds(&mut self, price_of: impl Fn(usize) -> i64, publish_time: i64) {
        for (i, t) in TOKENS.iter().enumerate() {
            let data = feed_data(i, price_of(i), publish_time);
            self.svm
                .set_account(
                    addr(&t.feed),
                    StockAccount {
                        lamports: 2_000_000,
                        data,
                        owner: addr(&ORACLE_PROGRAM_ID),
                        executable: false,
                        rent_epoch: 0,
                    },
                )
                .unwrap();
        }
    }

    /// Fulfill the pending VRF request (MagicSVM runs it one slot after the request).
    pub fn fulfill_vrf(&mut self) {
        let slot = self.svm.get_sysvar::<Clock>().slot;
        let results = self.svm.warp_to_slot(slot + 1);
        assert_eq!(results.len(), 1, "expected exactly one VRF fulfillment");
        if let Err(f) = &results[0] {
            panic!("callback_deal failed: {:?}\n{}", f.err, f.meta.logs.join("\n"));
        }
    }

    /// Everything up to and including the VRF callback.
    pub fn to_dealt(&mut self) {
        self.seat_all();
        let host = self.host.insecure_clone();
        for s in 0..MAX_SEATS {
            let d = self.delegate_hand_ix(s, &host);
            self.ok(BASE, &host, &[d], "delegate_hand");
        }
        let st = self.start_ix(&host);
        self.ok(BASE, &host, &[st], "start_game");
        let deal = self.deal_ix(&host, 7);
        self.ok(ER, &host, &[deal], "deal");
        self.fulfill_vrf();
    }
}

pub fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[market_holdem::config::CONFIG_SEED], &market_holdem::ID).0
}

pub fn program_data_pda() -> Pubkey {
    Pubkey::find_program_address(&[market_holdem::ID.as_ref()], &BPF_LOADER_UPGRADEABLE).0
}

/// A `cancel_table` for a SOL or demo table (2 accounts per seated player).
pub fn cancel_ix(env: &Env, caller: &Keypair, seats: usize) -> Instruction {
    let mut extra = vec![];
    for s in 0..seats {
        extra.push(AccountMeta::new(addr(&kp_pk(&env.players[s])), false));
        extra.push(AccountMeta::new(addr(&env.hand(s)), false));
    }
    ix(
        instruction::CancelTable {},
        accounts::CancelTable {
            caller: kp_pk(caller),
            config: config_pda(),
            table: env.table(),
            vault: env.vault(),
            system_program: system_program::ID,
            mint: None,
            vault_ata: None,
            token_program: None,
            associated_token_program: None,
            chip_mint: None,
        },
        extra,
    )
}

pub fn market_holdem_program_identity() -> Pubkey {
    ephemeral_rollups_sdk::vrf::consts::program_identity_pubkey(&market_holdem::ID)
}

pub fn feed_data(token_index: usize, price: i64, publish_time: i64) -> Vec<u8> {
    let token = &TOKENS[token_index];
    let mut d = Vec::with_capacity(144);
    d.extend_from_slice(&FEED_DISCRIMINATOR);
    d.extend_from_slice(&[7u8; 32]);
    d.push(1); // Full
    d.extend_from_slice(&token.feed.to_bytes());
    d.extend_from_slice(&price.to_le_bytes());
    d.extend_from_slice(&0u64.to_le_bytes());
    d.extend_from_slice(&(-token.exponent).to_le_bytes());
    d.extend_from_slice(&publish_time.to_le_bytes());
    d.extend_from_slice(&(publish_time - 1).to_le_bytes());
    d.extend_from_slice(&price.to_le_bytes());
    d.extend_from_slice(&0u64.to_le_bytes());
    d.extend_from_slice(&9u64.to_le_bytes()); // posted_slot
    d.extend_from_slice(&(publish_time * 1000).to_le_bytes());
    d.resize(144, 0);
    d
}

pub fn dealt_feeds(mask: u32) -> Vec<Pubkey> {
    (0..TOKENS.len()).filter(|i| mask & (1 << i) != 0).map(|i| TOKENS[i].feed).collect()
}

pub fn assert_err_contains(res: Result<(), String>, needle: &str) {
    match res {
        Ok(()) => panic!("expected failure containing {needle:?}"),
        Err(e) => assert!(e.contains(needle), "expected {needle:?} in:\n{e}"),
    }
}


// ---------------------------------------------------------------- milestone 3 helpers

pub const ESCROW_INDEX: u8 = 255;
pub const INSTRUCTIONS_SYSVAR: Pubkey = Pubkey::from_str_const("Sysvar1nstructions1111111111111111111111111");

impl Env {
    pub fn crank(&self) -> Pubkey {
        market_holdem::crank_pda(&self.table(), self.table_id)
    }
    pub fn escrow(&self) -> Pubkey {
        market_holdem::action_escrow_pda(&self.table())
    }
    /// Move the unix clock forward on both ledgers (slots unchanged).
    pub fn advance_time(&mut self, secs: i64) -> i64 {
        let mut clock = self.svm.ephemeral().get_sysvar::<Clock>();
        clock.unix_timestamp += secs;
        self.svm.set_sysvar(&clock);
        clock.unix_timestamp
    }

    pub fn er_slot(&self) -> u64 {
        self.svm.ephemeral().get_sysvar::<Clock>().slot
    }

    /// Dealt, start prices snapshotted, crank running. Returns the dealt feed list.
    pub fn to_betting(&mut self, price_of: impl Fn(usize) -> i64) -> Vec<Pubkey> {
        self.to_dealt();
        self.set_feeds(price_of, NOW - 1);
        let feeds = dealt_feeds(self.read_table(ER).dealt_mask);
        let host = self.host.insecure_clone();
        let ob = self.open_betting_ix(&host, &feeds);
        self.ok(ER, &host, &[ob], "open_betting");
        feeds
    }

    pub fn act_ix(&self, signer: &Keypair, action: Action, session_token: Option<Pubkey>) -> Instruction {
        ix(
            instruction::Act { action },
            {
                let t = self.read_table(ER);
                // token tables: the acting seat's CHIP stack and the pot
                let chips = (t.chip_mint != Pubkey::default()).then(|| {
                    let stack = market_holdem::escrow::stack_pda(&self.table(), &t.seats[t.to_act as usize]).0;
                    (
                        stack,
                        anchor_spl::associated_token::get_associated_token_address(&stack, &t.chip_mint),
                        anchor_spl::associated_token::get_associated_token_address(&self.vault(), &t.chip_mint),
                    )
                });
                accounts::Act {
                    signer: kp_pk(signer),
                    table: self.table(),
                    session_token,
                    stack: chips.map(|c| c.0),
                    stack_ata: chips.map(|c| c.1),
                    pot_ata: chips.map(|c| c.2),
                    token_program: chips.map(|_| anchor_spl::token::ID),
                }
            },
            vec![],
        )
    }

    /// The seat to act plays `action` with its own wallet.
    pub fn act(&mut self, action: Action) -> Result<(), String> {
        let seat = self.read_table(ER).to_act as usize;
        let p = self.players[seat].insecure_clone();
        let i = self.act_ix(&p, action, None);
        self.send(ER, &p, &[i])
    }

    pub fn play(&mut self, actions: &[Action]) {
        for a in actions {
            if let Err(e) = self.act(*a) {
                panic!("act {a:?} failed: {e}");
            }
        }
    }

    pub fn tick_ix(&self) -> Instruction {
        ix(
            instruction::Tick {},
            accounts::Tick { table: self.table(), instructions_sysvar: INSTRUCTIONS_SYSVAR },
            vec![],
        )
    }

    /// What a Hydra cranker sends: `Trigger` followed by the crank's scheduled instruction
    /// (crank-counter MagicSVM test pattern).
    pub fn crank_run(&self, cranker: &Keypair) -> Vec<Instruction> {
        vec![
            Instruction::new_with_bytes(
                hydra_api::ephemeral::ID,
                &[hydra_api::ix::TRIGGER],
                vec![
                    AccountMeta::new(addr(&self.crank()), false),
                    AccountMeta::new(cranker.pubkey(), true),
                    AccountMeta::new_readonly(addr(&INSTRUCTIONS_SYSVAR), false),
                ],
            ),
            self.tick_ix(),
        ]
    }

    /// DLP `TopUpEphemeralBalance` for the table's action escrow (magic-actions test pattern).
    pub fn top_up_escrow_ix(&self, payer: &Keypair, lamports: u64) -> Instruction {
        let mut data = DlpDiscriminator::TopUpEphemeralBalance.to_vec();
        data.extend_from_slice(&lamports.to_le_bytes());
        data.push(ESCROW_INDEX);
        Instruction {
            program_id: addr(&DELEGATION_PROGRAM_ID),
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(addr(&self.vault()), false),
                AccountMeta::new(addr(&self.escrow()), false),
                AccountMeta::new_readonly(addr(&system_program::ID), false),
            ],
            data,
        }
    }

    pub fn settle_ix(&self, payer: &Keypair, feeds: &[Pubkey]) -> Instruction {
        self.settle_ix_with(payer, feeds, None)
    }

    /// `settle`, passing a token table's `TokenPayout` record.
    pub fn settle_ix_with(&self, payer: &Keypair, feeds: &[Pubkey], payout: Option<Pubkey>) -> Instruction {
        // like the SDK: a permission that was never created (voided before `deal`) is None
        let perm = |s| {
            let p = EphemeralPermission::find_pda(&self.hand(s)).0;
            self.svm.get_account_for(ER, &addr(&p)).filter(|a| a.lamports > 0).map(|_| p)
        };
        ix(
            instruction::Settle {},
            accounts::Settle {
                payer: kp_pk(payer),
                table: self.table(),
                hand0: self.hand(0),
                hand1: self.hand(1),
                hand2: self.hand(2),
                hand3: self.hand(3),
                permission0: perm(0),
                permission1: perm(1),
                permission2: perm(2),
                permission3: perm(3),
                permission_program: PERMISSION_PROGRAM_ID,
                ephemeral_vault: EPHEMERAL_VAULT_ID,
                // none before open_betting
                crank: (self.read_table(ER).crank != Pubkey::default()).then(|| self.crank()),
                hydra_program: pk(&hydra_api::ephemeral::ID),
                magic_fee_vault: magic_fee_vault_pda_from_validator(&pk(&self.svm.validator_identity())),
                vault: self.vault(),
                magic_program: MAGIC_PROGRAM_ID,
                magic_context: ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID,
                payout,
            },
            feeds.iter().map(|f| AccountMeta::new_readonly(addr(f), false)).collect(),
        )
    }

    pub fn claim_payout_ix(&self) -> Instruction {
        let seat = |s: usize| kp_pk(&self.players[s]);
        ix(
            instruction::ClaimPayout {},
            accounts::ClaimPayout {
                table: self.table(),
                vault: self.vault(),
                seat0: seat(0),
                seat1: seat(1),
                seat2: seat(2),
                seat3: seat(3),
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    pub fn balances(&self) -> [u64; MAX_SEATS] {
        let mut b = [0; MAX_SEATS];
        for (s, p) in self.players.iter().enumerate() {
            b[s] = self.svm.get_balance(&p.pubkey()).unwrap_or(0);
        }
        b
    }

    pub fn vault_balance(&self) -> u64 {
        self.svm.get_account_for(BASE, &addr(&self.vault())).map_or(0, |a| a.lamports)
    }

    /// Create a gum SessionTokenV2 for `authority` targeting market_holdem (session-keys MagicSVM
    /// test pattern). Returns (session signer, token PDA).
    pub fn create_session(&mut self, authority: &Keypair, valid_secs: i64) -> (Keypair, Pubkey) {
        let signer = Keypair::new();
        let token = Pubkey::find_program_address(
            &[
                SessionTokenV2::SEED_PREFIX.as_bytes(),
                market_holdem::ID.as_ref(),
                kp_pk(&signer).as_ref(),
                kp_pk(authority).as_ref(),
            ],
            &session_keys::ID,
        )
        .0;
        let create = Instruction {
            program_id: addr(&session_keys::ID),
            accounts: session_keys::accounts::CreateSessionTokenV2 {
                session_token: token,
                session_signer: kp_pk(&signer),
                fee_payer: kp_pk(authority),
                authority: kp_pk(authority),
                target_program: market_holdem::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None)
            .into_iter()
            .map(|m| AccountMeta { pubkey: addr(&m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable })
            .collect(),
            data: session_keys::instruction::CreateSessionV2 {
                top_up: Some(true),
                valid_until: Some(NOW + valid_secs),
                lamports: Some(5_000_000),
            }
            .data(),
        };
        let tx = Transaction::new(
            &[authority, &signer],
            Message::new(&[create], Some(&authority.pubkey())),
            self.svm.latest_blockhash_for(BASE),
        );
        if let Err(f) = self.svm.send_transaction_to(BASE, tx) {
            panic!("create session: {:?}\n{}", f.err, f.meta.logs.join("\n"));
        }
        self.svm.expire_blockhash_for(BASE);
        (signer, token)
    }
}
