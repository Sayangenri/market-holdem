use anchor_lang::prelude::*;

#[error_code]
pub enum HoldemError {
    #[msg("Buy-in out of range")]
    BadBuyIn,
    #[msg("Table is not in the required phase")]
    WrongPhase,
    #[msg("Table is full")]
    TableFull,
    #[msg("Table is not full")]
    TableNotFull,
    #[msg("Player already seated")]
    AlreadySeated,
    #[msg("Signer is not seated at this table")]
    NotSeated,
    #[msg("Seat index out of range")]
    BadSeat,
    #[msg("Account does not match the expected PDA")]
    BadAccount,
    #[msg("Hand is not delegated yet")]
    HandNotDelegated,
    #[msg("Only the host can cancel before the timeout")]
    CancelTooEarly,
    #[msg("Refund account list does not match the seats")]
    BadRefundAccounts,
    #[msg("A VRF request is already pending")]
    VrfPending,
    #[msg("VRF callback does not match the pending request")]
    StaleVrfCallback,
    #[msg("Cards were already dealt")]
    AlreadyDealt,
    #[msg("Cards are not dealt yet")]
    NotDealt,
    #[msg("Oracle feed account is invalid")]
    BadFeed,
    #[msg("Oracle price is stale")]
    StalePrice,
    #[msg("Oracle price is not positive")]
    BadPrice,
    #[msg("Feed accounts do not match the dealt tokens")]
    BadFeedList,
    #[msg("Action not allowed now")]
    IllegalAction,
    #[msg("It is not this player's turn")]
    NotYourTurn,
    #[msg("Wrong Hydra crank account")]
    BadCrank,
    #[msg("Wrong magic fee vault for this table's validator")]
    BadFeeVault,
    #[msg("Validator account required")]
    MissingValidator,
    #[msg("Turn has not timed out")]
    NotTimedOut,
    #[msg("Table is not settled")]
    NotSettled,
    #[msg("Payout accounts do not match the table")]
    BadPayoutAccounts,
    #[msg("Vault balance does not cover the payouts")]
    VaultShort,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Minimum hand length must be at most 30 minutes")]
    BadMarketSecs,
    #[msg("The market is still running: showdown is not due yet")]
    MarketRunning,
}
