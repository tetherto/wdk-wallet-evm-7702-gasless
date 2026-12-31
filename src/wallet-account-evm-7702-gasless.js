// Copyright 2024 Tether Operations Limited
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

'use strict'

import { Contract, hexlify, keccak256, randomBytes, toBeHex, toUtf8Bytes } from 'ethers'

import { AssertionError, DisposalError, ValueError } from '@tetherto/wdk-wallet'

import { WalletAccountEvm } from '@tetherto/wdk-wallet-evm'

import { PrivateKeySignerEvm } from '@tetherto/wdk-wallet-evm/signers'

import { calculateUserOperationMaxGasCost, fetchAccountNonce, sendJsonRpcRequest } from 'abstractionkit'

import WalletAccountReadOnlyEvm7702Gasless from './wallet-account-read-only-evm-7702-gasless.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */

/** @typedef {import('@tetherto/wdk-wallet-evm').KeyPair} KeyPair */
/** @typedef {import('@tetherto/wdk-wallet-evm/signers').ISignerEvm} ISignerEvm */
/** @typedef {import('@tetherto/wdk-wallet-evm').SignerOptions} SignerOptions */

/** @typedef {import('@tetherto/wdk-wallet-evm').EvmTransaction} EvmTransaction */
/** @typedef {import('@tetherto/wdk-wallet-evm').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet-evm').EvmTransferOptions} EvmTransferOptions */
/** @typedef {import('@tetherto/wdk-wallet-evm').TransferResult} TransferResult */
/** @typedef {import('@tetherto/wdk-wallet-evm').ApproveOptions} ApproveOptions */

/** @typedef {import('abstractionkit').UserOperationV8} UserOperationV8 */
/** @typedef {import('abstractionkit').TokenQuote} TokenQuote */

/** @typedef {import('./wallet-account-read-only-evm-7702-gasless.js').Evm7702GaslessWalletConfig} Evm7702GaslessWalletConfig */
/** @typedef {import('./wallet-account-read-only-evm-7702-gasless.js').Evm7702GaslessPaymasterTokenConfig} Evm7702GaslessPaymasterTokenConfig */
/** @typedef {import('./wallet-account-read-only-evm-7702-gasless.js').Evm7702GaslessSponsorshipPolicyConfig} Evm7702GaslessSponsorshipPolicyConfig */
/** @typedef {import('./wallet-account-read-only-evm-7702-gasless.js').TypedData} TypedData */

/**
 * @typedef {Object} TransactionQuote
 * @property {bigint} fee - The estimated fee.
 * @property {number} createdAt - Timestamp from Date.now() at cache insertion, used for TTL eviction.
 * @property {UserOperationV8} sponsoredOp - The paymaster-populated user operation, reusable for sendTransaction.
 * @property {TokenQuote} [tokenQuote] - Token-paymaster fee data. Populated on the token-payment flow; absent on sponsored flows.
 */

const USDT_MAINNET_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7'

const ERC20_APPROVE_ABI = ['function approve(address spender, uint256 amount) returns (bool)']

const QUOTE_CACHE_TTL_MS = 2 * 60 * 1000

const NONCE_KEY_SHIFT = 64n
const MAX_UINT192 = (1n << 192n) - 1n

/** @implements {IWalletAccount} */
export default class WalletAccountEvm7702Gasless extends WalletAccountReadOnlyEvm7702Gasless {
  /**
   * Creates a new evm 7702 gasless wallet account.
   *
   * @overload
   * @param {string | Uint8Array} seed - A BIP-39 mnemonic seed phrase, or a raw BIP-32 master seed (16-64 bytes).
   * @param {string} path - The BIP-44 derivation path (e.g. "0'/0/0").
   * @param {Evm7702GaslessWalletConfig} config - The configuration object.
   */

  /**
   * Creates a new evm 7702 gasless wallet account from a BIP-39 seed at path m/44'/60'/0'/0/0.
   *
   * @overload
   * @param {string | Uint8Array} seed - A BIP-39 mnemonic seed phrase, or a raw BIP-32 master seed (16-64 bytes).
   * @param {Evm7702GaslessWalletConfig} config - The configuration object.
   */

  /**
   * Creates a new evm 7702 gasless wallet account using a signer.
   *
   * The signer is wiped on {@link dispose} only if `shouldWipeSignerOnDisposal` is set.
   *
   * @overload
   * @param {ISignerEvm} signer - A signer implementing the EVM signer interface.
   * @param {Evm7702GaslessWalletConfig & SignerOptions} config - The configuration object.
   */

  /**
   * Creates a new evm 7702 gasless wallet account from a wallet-evm account.
   *
   * The wallet-evm account is not disposed on {@link dispose}.
   *
   * @overload
   * @param {WalletAccountEvm} account - The wallet-evm account.
   * @param {Evm7702GaslessWalletConfig} config - The configuration object.
   */
  constructor (seedOrSignerOrAccount, pathOrConfig, config) {
    const overload = seedOrSignerOrAccount instanceof WalletAccountEvm
      ? 'account'
      : typeof seedOrSignerOrAccount === 'string' || seedOrSignerOrAccount instanceof Uint8Array
        ? 'seed'
        : 'signer'

    const [ownerAccount, resolvedConfig] = overload === 'account'
      ? [seedOrSignerOrAccount, pathOrConfig]
      : [
          new WalletAccountEvm(seedOrSignerOrAccount, pathOrConfig, config),
          typeof pathOrConfig === 'string' ? config : pathOrConfig
        ]

    try {
      super(undefined, resolvedConfig)
    } catch (error) {
      if (overload !== 'account') ownerAccount.dispose()

      throw error
    }

    /**
     * The evm 7702 gasless wallet account configuration.
     *
     * @protected
     * @type {Evm7702GaslessWalletConfig}
     */
    this._config = resolvedConfig

    /** @private */
    this._ownerAccount = ownerAccount

    /** @private */
    this._shouldWipeOwnerAccountOnDisposal = overload !== 'account'

    /** @private */
    this._evm7702GaslessReadOnlyAccount = undefined

    /**
     * Cache of recently-quoted transactions keyed by serialized tx plus the build-relevant
     * paymaster config (see _getTxKey). sendTransaction, signTransaction, and transfer consume an
     * entry to skip the gas-estimation + paymaster round-trip when the same tx was just quoted
     * under the same paymaster mode/token. Entries expire after QUOTE_CACHE_TTL_MS; expired
     * entries are swept on insert.
     *
     * @private
     * @type {Map<string, TransactionQuote>}
     */
    this._quoteCache = new Map()

    /** @private */
    this._disposed = false
  }

  /**
   * True if the account has been disposed.
   *
   * @type {boolean}
   */
  get disposed () {
    return this._disposed
  }

  /**
   * Creates a new evm 7702 gasless wallet account from a raw private key.
   *
   * The account owns the key and wipes it on {@link dispose}.
   *
   * @param {string | Uint8Array} privateKey - The raw private key (hex string with or without 0x, or 32 bytes).
   * @param {Evm7702GaslessWalletConfig} config - The configuration object.
   * @returns {WalletAccountEvm7702Gasless} The wallet account.
   */
  static fromPrivateKey (privateKey, config) {
    return new WalletAccountEvm7702Gasless(new PrivateKeySignerEvm(privateKey), { ...config, shouldWipeSignerOnDisposal: true })
  }

  /**
   * The derivation path of this account (see [BIP-44](https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki)),
   * or null if the account's signer is not bound to a BIP-44 position (e.g. private-key signers).
   *
   * @type {string | null}
   */
  get path () {
    return this._ownerAccount.path
  }

  /**
   * The account's key pair.
   *
   * The uint8 arrays are bound to the wallet account, so any external change will reflect to the internal representation. For this reason,
   * it's strongly recommended to treat the key pair as a read-only view of the keys. While it's still technically possible to alter their
   * content, client code should never do so.
   *
   * @type {KeyPair | null}
   */
  get keyPair () {
    return this._ownerAccount.keyPair
  }

  /**
   * Returns the account's address, which is the owner's address (the EOA delegated through EIP-7702).
   *
   * @returns {Promise<string>} The account's address.
   */
  async getAddress () {
    return await this._ownerAccount.getAddress()
  }

  /**
   * Signs a message.
   *
   * @param {string} message - The message to sign.
   * @returns {Promise<string>} The message's signature.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sign (message) {
    this._guardDisposed()

    return await this._ownerAccount.sign(message)
  }

  /**
   * Signs typed data according to EIP-712.
   *
   * User operations are refused, since signing one here would skip the paymaster and fee checks.
   * Use {@link signTransaction}, {@link sendTransaction} or {@link transfer} instead.
   *
   * @param {TypedData} typedData - The typed data to sign.
   * @returns {Promise<string>} The typed data signature.
   * @throws {DisposalError} If the account has been disposed.
   * @throws {ValueError} If the typed data is a user operation.
   */
  async signTypedData ({ domain, types, message }) {
    this._guardDisposed()

    if (WalletAccountReadOnlyEvm7702Gasless._isUserOperationTypedData({ domain, types, message })) {
      throw new ValueError("User operations cannot be signed as typed data. Use 'signTransaction' instead.")
    }

    return await this._ownerAccount.signTypedData({ domain, types, message })
  }

  /**
   * Signs a transaction, producing a self-contained user operation that can later be broadcast
   * with `sendTransaction` (or `quoteSendTransaction`'d) without any further owner interaction.
   *
   * The pre-signed EIP-7702 authorization is baked in when the EOA is not yet delegated to the
   * configured address. Note that the nonce is fixed at sign time, so a signed operation must be
   * broadcast before the account's nonce moves.
   *
   * If the transaction is not sponsored and `transactionMaxFee` is set, it also estimates the
   * transaction's costs and checks them against that ceiling: the one `config` sets, otherwise the account's. The fee check and the signature
   * always cover the same prepared user operation.
   *
   * @param {EvmTransaction | EvmTransaction[]} tx - The transaction, or an array of multiple transactions to send in batch.
   * @param {Partial<Evm7702GaslessPaymasterTokenConfig | Evm7702GaslessSponsorshipPolicyConfig>} [config] - If set, overrides the given configuration options.
   * @returns {Promise<UserOperationV8>} The signed user operation.
   * @throws {Error} If the transaction is not sponsored, and the transaction's cost surpasses the transaction max. fee option.
   * @throws {ValueError} If the account configuration sets `transactionMaxFee` and `config` switches to another payment mode or paymaster token without setting its own.
   * @throws {ConfigurationError} If the paymaster RPC returns no paymaster.
   * @throws {ConfigurationError} If, in token mode, the configured `paymasterAddress` does not match the paymaster address returned by the paymaster RPC.
   * @throws {AbstractionKitError} If, in token mode, the paymaster's final response raises the token cost above the fee the operation approves to the paymaster.
   * @throws {Error} If `nonceKey` is a bigint outside the uint192 range (0 to 2^192 - 1).
   * @throws {DisposalError} If the account has been disposed.
   * @throws {ValueError} If `config` sets a `delegationAddress` other than the account's.
   */
  async signTransaction (tx, config) {
    this._guardDisposed()

    const mergedConfig = this._mergeCallConfig(config)

    const txs = [tx].flat()
    const transactionMaxFee = this._getMaxFee(config, 'transactionMaxFee')
    const needFee = transactionMaxFee !== undefined
    const prepared = await this._prepareForSend(tx, txs, mergedConfig, { needFee })

    if (needFee && prepared.fee > transactionMaxFee) {
      throw new Error('Exceeded maximum fee cost for transaction operation.')
    }

    const userOp = await this._signPreparedUserOperation(prepared)

    this._quoteCache.clear()

    return userOp
  }

  /**
   * Approves a specific amount of tokens to a spender.
   *
   * @param {ApproveOptions} options - The approve options.
   * @returns {Promise<TransactionResult>} The transaction's result.
   * @throws {Error} If trying to approve usdts on ethereum with allowance not equal to zero (due to the usdt allowance reset requirement).
   * @throws {Error} If the transaction is not sponsored, and the transaction's cost surpasses the transaction max. fee option.
   * @throws {ConfigurationError} If the paymaster RPC returns no paymaster.
   * @throws {ConfigurationError} If, in token mode, the configured `paymasterAddress` does not match the paymaster address returned by the paymaster RPC.
   * @throws {AbstractionKitError} If, in token mode, the paymaster's final response raises the token cost above the fee the operation approves to the paymaster.
   * @throws {DisposalError} If the account has been disposed.
   */
  async approve (options) {
    this._guardDisposed()

    const { token, spender, amount } = options
    const chainId = await this._getChainId()

    if (chainId === 1n && token.toLowerCase() === USDT_MAINNET_ADDRESS.toLowerCase()) {
      const currentAllowance = await this.getAllowance(token, spender)
      if (currentAllowance > 0n && BigInt(amount) > 0n) {
        throw new Error(
          'USDT requires the current allowance to be reset to 0 before setting a new non-zero value. Please send an "approve" transaction with an amount of 0 first.'
        )
      }
    }

    const contract = new Contract(token, ERC20_APPROVE_ABI)

    const tx = {
      to: token,
      value: 0,
      data: contract.interface.encodeFunctionData('approve', [spender, amount])
    }

    return await this.sendTransaction(tx)
  }

  /**
   * Quotes the costs of a send transaction operation. A quote never signs an
   * EIP-7702 authorization: quoting is excluded from policy evaluation, so a real
   * authorization signed here would never be seen by the policy engine. For an
   * undelegated EOA the authorization is left unsigned (abstractionkit fills in
   * placeholder signature fields) only so the bundler can simulate the account.
   *
   * When the EOA is already delegated no authorization is needed, and the built
   * user operation is cached against the serialized transaction so that a subsequent
   * sendTransaction / signTransaction / transfer call with the same tx can skip the
   * gas-estimation + paymaster round-trip, after a lightweight on-chain nonce check that
   * re-quotes only if the nonce has moved. Cache entries expire after 2 minutes. A quote
   * built with a placeholder authorization is never cached, as it can never be reused for
   * a send.
   *
   * An already-signed user operation (as returned by `signTransaction`) may also be passed; in that
   * case no gas-estimation or paymaster round-trip is performed. Its fee is 0 in sponsored mode if
   * the operation has a paymaster; otherwise it is read from the operation's own gas fields (in
   * token-paymaster mode this reflects the native gas ceiling, not the token amount).
   *
   * @param {EvmTransaction | EvmTransaction[] | UserOperationV8} tx - The transaction, an array of multiple transactions to send in batch, or an already-signed user operation.
   * @param {Partial<Evm7702GaslessPaymasterTokenConfig | Evm7702GaslessSponsorshipPolicyConfig>} [config] - If set, overrides the given configuration options.
   * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transaction's quotes.
   * @throws {ConfigurationError} If, in token mode, the paymaster RPC returns no paymaster.
   * @throws {ConfigurationError} If, in token mode, the configured `paymasterAddress` does not match the paymaster address returned by the paymaster RPC.
   * @throws {AbstractionKitError} If, in token mode, the paymaster's final response raises the token cost above the fee the operation approves to the paymaster.
   * @throws {ValueError} If `config` sets a `delegationAddress` other than the account's.
   */
  async quoteSendTransaction (tx, config) {
    const mergedConfig = this._mergeCallConfig(config)

    // Assert the provider is on the configured chain before building anything
    // against a mismatched RPC.
    await this._getChainId()

    const { isSponsored } = mergedConfig

    if (WalletAccountEvm7702Gasless._isSignedUserOperation(tx)) {
      return { fee: isSponsored && tx.paymaster ? 0n : WalletAccountEvm7702Gasless._getSignedUserOperationFee(tx) }
    }

    if (isSponsored) {
      return { fee: 0n }
    }

    // A quote must not sign: it is excluded from policy evaluation, so a real EIP-7702
    // authorization signed here would never be seen by the policy engine. The bundler only
    // needs the delegation target and chain to simulate the account, so the authorization
    // is left unsigned and abstractionkit fills in placeholder signature fields.
    const eip7702Auth = await this._getQuoteAuthorization(mergedConfig)
    const result = await this._getUserOperationGasCost([tx].flat(), mergedConfig, { eip7702Auth })
    const fee = BigInt(result.fee)

    this._sweepExpiredQuotes()

    // An operation carrying a placeholder authorization is only good for the estimate:
    // it can never be reused for a send, so it is not cached.
    if (eip7702Auth === null) {
      this._quoteCache.set(WalletAccountEvm7702Gasless._getTxKey(tx, mergedConfig), {
        fee,
        createdAt: Date.now(),
        sponsoredOp: result.sponsoredOp,
        tokenQuote: result.tokenQuote
      })
    }

    return { fee }
  }

  /**
   * Sends a transaction.
   *
   * If the transaction is not sponsored, it also estimates the transaction's costs and checks them
   * against the transaction max. fee option (the one `config` sets, otherwise the account's). The fee check and the signature always cover the same
   * prepared user operation.
   *
   * An already-signed user operation (as returned by `signTransaction`) may also be passed; in that
   * case it is broadcast directly to the bundler, reusing the nonce and EIP-7702 authorization baked
   * in at sign time. The max-fee check is skipped here: token-paymaster fees cannot be reconstructed
   * from a signed user operation (`_getSignedUserOperationFee` returns native wei, while
   * `transactionMaxFee` is in paymaster-token units), so the ceiling only applies when this wallet
   * builds/signs the operation with `transactionMaxFee` configured.
   *
   * The fee returned for an already-signed user operation is 0 in sponsored mode if the operation has
   * a paymaster; otherwise it is read from the operation's own gas fields.
   *
   * @param {EvmTransaction | EvmTransaction[] | UserOperationV8} tx - The transaction, an array of multiple transactions to send in batch, or an already-signed user operation.
   * @param {Partial<Evm7702GaslessPaymasterTokenConfig | Evm7702GaslessSponsorshipPolicyConfig>} [config] - If set, overrides the given configuration options.
   * @returns {Promise<TransactionResult>} The transaction's result.
   * @throws {Error} If the transaction is not sponsored, and the transaction's cost surpasses the transaction max. fee option.
   * @throws {ValueError} If the account configuration sets `transactionMaxFee` and `config` switches to another payment mode or paymaster token without setting its own.
   * @throws {ConfigurationError} If the paymaster RPC returns no paymaster.
   * @throws {ConfigurationError} If, in token mode, the configured `paymasterAddress` does not match the paymaster address returned by the paymaster RPC.
   * @throws {AbstractionKitError} If, in token mode, the paymaster's final response raises the token cost above the fee the operation approves to the paymaster.
   * @throws {Error} If `nonceKey` is a bigint outside the uint192 range (0 to 2^192 - 1).
   * @throws {DisposalError} If the account has been disposed.
   * @throws {ValueError} If `config` sets a `delegationAddress` other than the account's.
   */
  async sendTransaction (tx, config) {
    this._guardDisposed()

    const mergedConfig = this._mergeCallConfig(config)

    // Assert the provider is on the configured chain before broadcasting a
    // signed UserOp or before `_getAuthorization` signs a 7702 authorization.
    await this._getChainId()

    if (WalletAccountEvm7702Gasless._isSignedUserOperation(tx)) {
      const fee = mergedConfig.isSponsored && tx.paymaster ? 0n : WalletAccountEvm7702Gasless._getSignedUserOperationFee(tx)

      const hash = await this._broadcastSignedUserOperation(tx)

      return { hash, fee }
    }

    const transactionMaxFee = this._getMaxFee(config, 'transactionMaxFee')

    const txs = [tx].flat()
    const prepared = await this._prepareForSend(tx, txs, mergedConfig)

    if (transactionMaxFee !== undefined && prepared.fee > transactionMaxFee) {
      throw new Error('Exceeded maximum fee cost for transaction operation.')
    }

    const hash = await this._sendUserOperation(prepared)
    return { hash, fee: prepared.fee }
  }

  /**
   * Transfers a token to another address.
   *
   * @param {EvmTransferOptions} options - The transfer's options.
   * @param {Partial<Evm7702GaslessPaymasterTokenConfig | Evm7702GaslessSponsorshipPolicyConfig>} [config] - If set, overrides the given configuration options.
   * @returns {Promise<TransferResult>} The transfer's result.
   * @throws {Error} If the estimated fee exceeds the configured `transferMaxFee`.
   * @throws {ValueError} If the account configuration sets `transferMaxFee` and `config` switches to another payment mode or paymaster token without setting its own.
   * @throws {ConfigurationError} If the paymaster RPC returns no paymaster.
   * @throws {ConfigurationError} If, in token mode, the configured `paymasterAddress` does not match the paymaster address returned by the paymaster RPC.
   * @throws {AbstractionKitError} If, in token mode, the paymaster's final response raises the token cost above the fee the operation approves to the paymaster.
   * @throws {Error} If `nonceKey` is a bigint outside the uint192 range (0 to 2^192 - 1).
   * @throws {DisposalError} If the account has been disposed.
   * @throws {ValueError} If `config` sets a `delegationAddress` other than the account's.
   */
  async transfer (options, config) {
    this._guardDisposed()

    const mergedConfig = this._mergeCallConfig(config)

    const transferMaxFee = this._getMaxFee(config, 'transferMaxFee')

    const tx = await WalletAccountEvm._getTransferTransaction(options)
    const txs = [tx]
    const prepared = await this._prepareForSend(tx, txs, mergedConfig)

    if (transferMaxFee !== undefined && prepared.fee > transferMaxFee) {
      throw new Error('Exceeded maximum fee cost for transfer operation.')
    }

    const hash = await this._sendUserOperation(prepared)
    return { hash, fee: prepared.fee }
  }

  /**
   * Returns a read-only copy of the account.
   *
   * @returns {Promise<WalletAccountReadOnlyEvm7702Gasless>} The read-only account.
   */
  async toReadOnlyAccount () {
    if (!this._evm7702GaslessReadOnlyAccount) {
      this._evm7702GaslessReadOnlyAccount = new WalletAccountReadOnlyEvm7702Gasless(await this.getAddress(), { ...this._config, provider: this._provider })
    }
    return this._evm7702GaslessReadOnlyAccount
  }

  /**
   * Disposes the wallet account. The owner's private key is erased only if the account owns its signer (created from a
   * seed, or from a signer with `shouldWipeSignerOnDisposal`); otherwise a signer or wallet-evm account you supplied is
   * left untouched.
   */
  dispose () {
    if (this._disposed) return

    this._quoteCache.clear()

    if (this._shouldWipeOwnerAccountOnDisposal) {
      this._ownerAccount.dispose()
    }

    this._disposed = true
  }

  /** @private */
  _guardDisposed () {
    if (this.disposed) {
      throw new DisposalError('The account has been disposed.')
    }
  }

  /**
   * Returns the fee cap that applies to a call: the one the call's options set, otherwise the account's.
   * A cap set to `undefined` counts as not set, so it never removes the account's cap. A call that pays in
   * another payment mode or paymaster token than the account must set its own cap, since the account's is in
   * another unit.
   *
   * @private
   * @param {Partial<Evm7702GaslessPaymasterTokenConfig | Evm7702GaslessSponsorshipPolicyConfig>} [config] - The call's configuration overrides.
   * @param {'transactionMaxFee' | 'transferMaxFee'} maxFeeOption - The fee cap option.
   * @returns {number | bigint | undefined} The fee cap, or `undefined` if the call is sponsored or no cap is set.
   * @throws {ValueError} If the account sets the cap and the call pays in another unit without setting its own.
   */
  _getMaxFee (config = {}, maxFeeOption) {
    const mergedConfig = { ...this._config, ...config }

    const feeUnit = WalletAccountEvm7702Gasless._getFeeUnit

    if (feeUnit(mergedConfig) === 'sponsored') {
      return undefined
    }

    if (feeUnit(mergedConfig) === feeUnit(this._config)) {
      return config[maxFeeOption] ?? this._config[maxFeeOption]
    }

    if (config[maxFeeOption] === undefined && this._config[maxFeeOption] !== undefined) {
      throw new ValueError(`The call options change the payment mode or paymaster token, so they must also set '${maxFeeOption}' in the new unit.`)
    }

    return config[maxFeeOption]
  }

  /**
   * Returns the unit a configuration pays fees in: `'sponsored'` or the paymaster token.
   *
   * @private
   * @param {Partial<Evm7702GaslessPaymasterTokenConfig | Evm7702GaslessSponsorshipPolicyConfig>} config - The configuration.
   * @returns {string} The fee unit.
   */
  static _getFeeUnit (config) {
    return config.isSponsored ? 'sponsored' : `token:${config.paymasterToken.address.toLowerCase()}`
  }

  /** @private */
  async _getAuthorization () {
    // The owner account may be configured for another chain, so its own chain id and nonce are not used.
    const chainId = await this._getChainId()
    if (chainId === 0n) {
      throw new AssertionError('The provider reported chain id 0, which would make the authorization valid on every chain.')
    }

    const nonce = await sendJsonRpcRequest(this._eip1193Provider, 'eth_getTransactionCount', [await this.getAddress(), 'pending'])

    const wdkAuth = await this._ownerAccount.signAuthorization({
      address: this._config.delegationAddress,
      chainId,
      nonce: Number(nonce)
    })

    return {
      chainId: toBeHex(wdkAuth.chainId),
      address: wdkAuth.address,
      nonce: toBeHex(wdkAuth.nonce),
      yParity: Number(wdkAuth.signature.yParity) === 0 ? '0x0' : '0x1',
      r: wdkAuth.signature.r,
      s: wdkAuth.signature.s
    }
  }

  /** @private */
  async _prepareForSend (tx, txs, config, { needFee = true } = {}) {
    // Assert the provider is on the configured chain before building anything
    // against a mismatched RPC.
    await this._getChainId()

    const nonce = await this._resolveNonce(config)

    // Left unsigned, since the bundler and paymaster receive it before the fee is checked.
    // `_signPreparedUserOperation` replaces it with the signed one.
    const eip7702Auth = await this._getQuoteAuthorization(config)

    if (nonce === undefined) {
      if (eip7702Auth === null) {
        const cached = await this._consumeFreshQuote(tx, config)
        if (cached?.sponsoredOp) {
          return {
            fee: cached.fee,
            sponsoredOp: cached.sponsoredOp,
            tokenQuote: cached.tokenQuote
          }
        }
      } else {
        this._consumeCachedQuote(tx, config)
      }
    }

    if (config.isSponsored || !needFee) {
      const { userOperation, tokenQuote } = await this._buildSponsoredUserOperation(txs, config, {
        eip7702Auth,
        nonce
      })
      return { fee: 0n, sponsoredOp: userOperation, tokenQuote }
    }

    const result = await this._getUserOperationGasCost(txs, config, { eip7702Auth, nonce })
    return {
      fee: BigInt(result.fee),
      sponsoredOp: result.sponsoredOp,
      tokenQuote: result.tokenQuote
    }
  }

  /** @private */
  async _signPreparedUserOperation (prepared) {
    const { sponsoredOp } = prepared

    if (sponsoredOp.eip7702Auth) {
      sponsoredOp.eip7702Auth = await this._getAuthorization()
    }

    const chainId = await this._getChainId()
    const typedData = await this._getUserOperationTypedData(sponsoredOp, chainId)

    sponsoredOp.signature = await this._ownerAccount.signTypedData({
      domain: typedData.domain,
      types: typedData.types,
      message: typedData.message
    })

    return sponsoredOp
  }

  /** @private */
  async _sendUserOperation (prepared) {
    const sponsoredOp = await this._signPreparedUserOperation(prepared)

    return await this._broadcastSignedUserOperation(sponsoredOp)
  }

  /**
   * Broadcasts an already-signed user operation directly to the bundler.
   *
   * @private
   * @param {UserOperationV8} userOp - The signed user operation.
   * @returns {Promise<string>} The user operation hash.
   */
  async _broadcastSignedUserOperation (userOp) {
    return await this._getBundler().sendUserOperation(userOp, await this._getEntryPointAddress())
  }

  /**
   * Determines whether a value is an already-signed UserOperation (as returned by `signTransaction`)
   * rather than an unsigned {@link EvmTransaction} (or array of them).
   *
   * @private
   * @param {EvmTransaction | EvmTransaction[] | UserOperationV8} tx - The value to inspect.
   * @returns {boolean} True if the value is a signed UserOperation.
   */
  static _isSignedUserOperation (tx) {
    return tx !== null &&
      typeof tx === 'object' &&
      !Array.isArray(tx) &&
      tx.sender !== undefined &&
      tx.callData !== undefined &&
      tx.signature !== undefined
  }

  /**
   * Computes the fee for an already-signed UserOperation from its own gas fields.
   *
   * In token-paymaster mode this reflects the native gas ceiling (in wei) rather than the token
   * amount: the token cost is set by the paymaster at sign time and cannot be reproduced from the
   * signed UserOperation.
   *
   * @private
   * @param {UserOperationV8} userOp - The signed UserOperation.
   * @returns {bigint} The fee, in the account's native coin (wei).
   */
  static _getSignedUserOperationFee (userOp) {
    return BigInt(calculateUserOperationMaxGasCost(userOp))
  }

  /** @private */
  async _consumeFreshQuote (tx, config = {}) {
    const cached = this._consumeCachedQuote(tx, config)
    if (!cached?.sponsoredOp) return cached

    const onChainNonce = await fetchAccountNonce(this._eip1193Provider, await this._getEntryPointAddress(), await this.getAddress())

    return cached.sponsoredOp.nonce === onChainNonce ? cached : null
  }

  /** @private */
  async _resolveNonce (config) {
    if (config.nonceKey !== undefined && config.nonceKey !== null) {
      let key
      if (typeof config.nonceKey === 'string') {
        key = BigInt(keccak256(toUtf8Bytes(config.nonceKey))) & MAX_UINT192
      } else {
        key = BigInt(config.nonceKey)
        if (key < 0n || key > MAX_UINT192) {
          throw new Error('nonceKey must be within the uint192 range (0 to 2^192 - 1).')
        }
      }
      return await fetchAccountNonce(this._eip1193Provider, await this._getEntryPointAddress(), await this.getAddress(), key)
    }

    if (config.parallel) {
      return BigInt(hexlify(randomBytes(24))) << NONCE_KEY_SHIFT
    }

    return undefined
  }

  /** @private */
  _consumeCachedQuote (tx, config = {}) {
    const key = WalletAccountEvm7702Gasless._getTxKey(tx, config)
    const quote = this._quoteCache.get(key)
    if (!quote) return null
    this._quoteCache.delete(key)
    if (Date.now() - quote.createdAt > QUOTE_CACHE_TTL_MS) return null
    return quote
  }

  /** @private */
  _sweepExpiredQuotes () {
    const now = Date.now()
    for (const [key, quote] of this._quoteCache) {
      if (now - quote.createdAt > QUOTE_CACHE_TTL_MS) {
        this._quoteCache.delete(key)
      }
    }
  }

  /** @private */
  static _getTxKey (tx, config = {}) {
    const txs = Array.isArray(tx) ? tx : [tx]
    return JSON.stringify({
      txs: txs.map(t => ({
        to: (t.to ?? '').toLowerCase(),
        value: BigInt(t.value || 0).toString(),
        data: t.data || '0x'
      })),
      delegationAddress: config.delegationAddress?.toLowerCase() ?? null,
      isSponsored: Boolean(config.isSponsored),
      paymasterToken: config.paymasterToken?.address?.toLowerCase() ?? null,
      paymasterAddress: config.paymasterAddress?.toLowerCase() ?? null,
      sponsorshipPolicyId: config.sponsorshipPolicyId ?? null
    })
  }
}
