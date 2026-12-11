// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AnchorRegistry
/// @notice Publishes Merkle roots and records credential revocations for authorized issuers.
/// @dev The deployer is initially the admin and an authorized issuer. Admin transfers do not
///      change issuer authorization.
contract AnchorRegistry {
    /*//////////////////////////////////////////////////////////////
                                STORAGE
    //////////////////////////////////////////////////////////////*/
    /// @notice Metadata recorded when a Merkle root is published.
    struct BatchRecord {
        address issuer; // Issuer that published the root.
        string batchId; // Issuer-provided identifier for the batch.
        uint64 publishedAt; // Publication timestamp in seconds.
        bool exists; // Distinguishes a published root from an unset record.
    }

    /// @notice Address allowed to manage issuer authorization and transfer admin rights.
    address public admin;

    /// @notice Whether each address may publish roots and revoke credentials.
    mapping(address => bool) public authorizedIssuers;

    /// @notice Batch metadata indexed by the published Merkle root.
    mapping(bytes32 => BatchRecord) public batches;

    /// @notice Whether each credential hash has been revoked.
    mapping(bytes32 => bool) public revokedCredentials;

    /// @notice Issuer that revoked each credential hash, if any.
    mapping(bytes32 => address) public revokedBy;
    /*//////////////////////////////////////////////////////////////
                             EVENTS
    //////////////////////////////////////////////////////////////*/
    /// @notice Emitted when admin rights are transferred.
    /// @param previousAdmin Address that held admin rights before the transfer.
    /// @param newAdmin Address that receives admin rights.
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    /// @notice Emitted when an issuer's authorization status changes.
    /// @param issuer Address whose authorization status changed.
    /// @param authorized Whether the issuer is authorized after the change.
    event IssuerAuthorized(address indexed issuer, bool authorized);

    /// @notice Emitted when an authorized issuer publishes a Merkle root.
    /// @param merkleRoot Published Merkle root.
    /// @param issuer Address that published the root.
    /// @param batchId Issuer-provided batch identifier.
    /// @param publishedAt Publication timestamp in seconds.
    event RootPublished(bytes32 indexed merkleRoot, address indexed issuer, string batchId, uint64 publishedAt);

    /// @notice Emitted when an authorized issuer revokes a credential.
    /// @param credentialHash Hash of the revoked credential.
    /// @param revokedBy Issuer that performed the revocation.
    /// @param revokedAt Revocation timestamp in seconds.
    event CredentialRevoked(bytes32 indexed credentialHash, address indexed revokedBy, uint64 revokedAt);
    /*//////////////////////////////////////////////////////////////
                            ERRORS
    //////////////////////////////////////////////////////////////*/
    /// @notice The caller is not the current admin.
    error AnchorRegistry__NotAdmin();
    /// @notice The caller is not an authorized issuer.
    error AnchorRegistry__NotAuthorizedIssuer();
    /// @notice A required address argument is the zero address.
    error AnchorRegistry__ZeroAddress();
    /// @notice A Merkle root or credential hash argument is zero.
    error AnchorRegistry__ZeroHash();
    /// @notice The supplied Merkle root already has a published batch.
    /// @param merkleRoot Root that was previously published.
    error AnchorRegistry__RootAlreadyPublished(bytes32 merkleRoot);
    /// @notice The credential hash has already been revoked.
    /// @param credentialHash Hash that was previously revoked.
    error AnchorRegistry__AlreadyRevoked(bytes32 credentialHash);
    /*//////////////////////////////////////////////////////////////
                            MODIFIERS
    //////////////////////////////////////////////////////////////*/
    modifier onlyAdmin() {
        if (msg.sender != admin) {
            revert AnchorRegistry__NotAdmin();
        }
        _;
    }

    modifier onlyAuthorizedIssuer() {
        if (!authorizedIssuers[msg.sender]) {
            revert AnchorRegistry__NotAuthorizedIssuer();
        }
        _;
    }

    /*//////////////////////////////////////////////////////////////
                            CONSTRUCTOR
    //////////////////////////////////////////////////////////////*/
    /// @notice Sets the deployer as admin and authorizes it as an issuer.
    constructor() {
        admin = msg.sender;
        authorizedIssuers[msg.sender] = true;
        emit AdminTransferred(address(0), msg.sender);
        emit IssuerAuthorized(msg.sender, true);
    }

    /*//////////////////////////////////////////////////////////////
                            FUNCTIONS
    //////////////////////////////////////////////////////////////*/
    /// @notice Transfers admin rights to a nonzero address.
    /// @param newAdmin Address that will become the admin.
    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) {
            revert AnchorRegistry__ZeroAddress();
        }
        address previousAdmin = admin;
        admin = newAdmin;
        emit AdminTransferred(previousAdmin, newAdmin);
    }

    /// @notice Grants or removes an address's permission to publish roots and revoke credentials.
    /// @param issuer Address whose authorization status will be updated.
    /// @param authorized True to authorize the issuer, false to revoke its authorization.
    function setIssuerAuthorization(address issuer, bool authorized) external onlyAdmin {
        if (issuer == address(0)) {
            revert AnchorRegistry__ZeroAddress();
        }
        // forge-lint: disable-next-line(missing-events-access-control)
        authorizedIssuers[issuer] = authorized;
        emit IssuerAuthorized(issuer, authorized);
    }

    /// @notice Publishes a unique, nonzero Merkle root with its batch metadata.
    /// @param merkleRoot Nonzero Merkle root to anchor.
    /// @param batchId Identifier for the batch associated with the root.
    function publishRoot(bytes32 merkleRoot, string calldata batchId) external onlyAuthorizedIssuer {
        if (merkleRoot == bytes32(0)) {
            revert AnchorRegistry__ZeroHash();
        }
        if (batches[merkleRoot].exists) {
            revert AnchorRegistry__RootAlreadyPublished(merkleRoot);
        }

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 ts = uint64(block.timestamp); // uint64 timestamps remain valid for hundreds of billions of years.
        batches[merkleRoot] = BatchRecord({issuer: msg.sender, batchId: batchId, publishedAt: ts, exists: true});

        emit RootPublished(merkleRoot, msg.sender, batchId, ts);
    }

    /// @notice Marks a nonzero credential hash as revoked.
    /// @param credentialHash Nonzero hash of the credential to revoke.
    function revokeCredential(bytes32 credentialHash) external onlyAuthorizedIssuer {
        if (credentialHash == bytes32(0)) {
            revert AnchorRegistry__ZeroHash();
        }

        if (revokedCredentials[credentialHash]) {
            revert AnchorRegistry__AlreadyRevoked(credentialHash);
        }

        revokedCredentials[credentialHash] = true;
        revokedBy[credentialHash] = msg.sender;

        // forge-lint: disable-next-line(unsafe-typecast)
        emit CredentialRevoked(credentialHash, msg.sender, uint64(block.timestamp));
    }

    /// @notice Checks whether a Merkle root has been published.
    /// @param merkleRoot Root to check.
    /// @return True if the root has a published batch record.
    function isRootAnchored(bytes32 merkleRoot) external view returns (bool) {
        return batches[merkleRoot].exists;
    }

    /// @notice Returns the batch metadata associated with a Merkle root.
    /// @param merkleRoot Root whose batch record to read.
    /// @return issuer Address that published the root, or zero if unset.
    /// @return batchId Issuer-provided batch identifier, or an empty string if unset.
    /// @return publishedAt Publication timestamp, or zero if unset.
    /// @return exists Whether the root has been published.
    function getBatch(bytes32 merkleRoot)
        external
        view
        returns (address issuer, string memory batchId, uint64 publishedAt, bool exists)
    {
        BatchRecord memory record = batches[merkleRoot];
        return (record.issuer, record.batchId, record.publishedAt, record.exists);
    }

    /// @notice Checks whether a credential hash has been revoked.
    /// @param credentialHash Credential hash to check.
    /// @return True if the credential hash has been revoked.
    function isCredentialRevoked(bytes32 credentialHash) external view returns (bool) {
        return revokedCredentials[credentialHash];
    }
}
