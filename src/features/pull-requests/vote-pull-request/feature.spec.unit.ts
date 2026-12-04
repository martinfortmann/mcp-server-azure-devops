import { WebApi } from 'azure-devops-node-api';
import { votePullRequest } from './feature';

describe('votePullRequest', () => {
  afterEach(() => {
    jest.resetAllMocks();
  });

  const createMocks = (gitApi: Record<string, jest.Mock>) => {
    const mockConnection: any = {
      getGitApi: jest.fn().mockResolvedValue(gitApi),
      connect: jest
        .fn()
        .mockResolvedValue({ authenticatedUser: { id: 'user-id' } }),
    };
    return mockConnection;
  };

  test('should vote on pull request as the authenticated user', async () => {
    const mockReviewer = {
      id: 'user-id',
      displayName: 'User',
      vote: 10,
    };
    const mockGitApi = {
      createPullRequestReviewer: jest.fn().mockResolvedValue(mockReviewer),
      getPullRequestById: jest.fn(),
    };
    const mockConnection = createMocks(mockGitApi);

    const result = await votePullRequest(
      mockConnection as WebApi,
      'test-project',
      'test-repo',
      123,
      { pullRequestId: 123, vote: 'approved' },
    );

    expect(result).toEqual({
      reviewer: { ...mockReviewer, vote: 'approved' },
    });
    expect(mockGitApi.getPullRequestById).not.toHaveBeenCalled();
    expect(mockGitApi.createPullRequestReviewer).toHaveBeenCalledWith(
      { vote: 10 },
      'test-repo',
      123,
      'user-id',
      'test-project',
    );
  });

  test.each([
    ['approvedWithSuggestions', 5],
    ['noVote', 0],
    ['waitingForAuthor', -5],
    ['rejected', -10],
  ] as const)('should map %s to %d', async (vote, value) => {
    const mockGitApi = {
      createPullRequestReviewer: jest
        .fn()
        .mockResolvedValue({ id: 'user-id', vote: value }),
    };
    const mockConnection = createMocks(mockGitApi);

    const result = await votePullRequest(
      mockConnection as WebApi,
      'test-project',
      'test-repo',
      123,
      { pullRequestId: 123, vote },
    );

    expect(result.reviewer.vote).toBe(vote);
    expect(mockGitApi.createPullRequestReviewer).toHaveBeenCalledWith(
      { vote: value },
      'test-repo',
      123,
      'user-id',
      'test-project',
    );
  });

  test('should derive repositoryId from pullRequestId when repositoryId is omitted', async () => {
    const mockGitApi = {
      getPullRequestById: jest.fn().mockResolvedValue({
        repository: { id: 'derived-repo' },
      }),
      createPullRequestReviewer: jest
        .fn()
        .mockResolvedValue({ id: 'user-id', vote: -10 }),
    };
    const mockConnection = createMocks(mockGitApi);

    const result = await votePullRequest(
      mockConnection as WebApi,
      'test-project',
      undefined,
      123,
      { pullRequestId: 123, vote: 'rejected' },
    );

    expect(result.reviewer.vote).toBe('rejected');
    expect(mockGitApi.getPullRequestById).toHaveBeenCalledWith(
      123,
      'test-project',
    );
    expect(mockGitApi.createPullRequestReviewer).toHaveBeenCalledWith(
      { vote: -10 },
      'derived-repo',
      123,
      'user-id',
      'test-project',
    );
  });

  test('should throw error when repositoryId cannot be derived', async () => {
    const mockGitApi = {
      getPullRequestById: jest.fn().mockResolvedValue(null),
      createPullRequestReviewer: jest.fn(),
    };
    const mockConnection = createMocks(mockGitApi);

    await expect(
      votePullRequest(mockConnection as WebApi, undefined, undefined, 123, {
        pullRequestId: 123,
        vote: 'approved',
      }),
    ).rejects.toThrow('repositoryId is required');
    expect(mockGitApi.createPullRequestReviewer).not.toHaveBeenCalled();
  });

  test('should throw error when the authenticated user cannot be resolved', async () => {
    const mockGitApi = {
      createPullRequestReviewer: jest.fn(),
    };
    const mockConnection = createMocks(mockGitApi);
    mockConnection.connect.mockResolvedValue({});

    await expect(
      votePullRequest(
        mockConnection as WebApi,
        'test-project',
        'test-repo',
        123,
        {
          pullRequestId: 123,
          vote: 'approved',
        },
      ),
    ).rejects.toThrow('Unable to determine the authenticated user');
    expect(mockGitApi.createPullRequestReviewer).not.toHaveBeenCalled();
  });

  test('should throw error when vote is invalid', async () => {
    const mockGitApi = {
      createPullRequestReviewer: jest.fn(),
    };
    const mockConnection = createMocks(mockGitApi);

    await expect(
      votePullRequest(
        mockConnection as WebApi,
        'test-project',
        'test-repo',
        123,
        {
          pullRequestId: 123,
          vote: 'invalid-vote' as any,
        },
      ),
    ).rejects.toThrow('Invalid vote value: invalid-vote');
  });

  test('should handle API errors correctly', async () => {
    const mockGitApi = {
      createPullRequestReviewer: jest
        .fn()
        .mockRejectedValue(new Error('API Error')),
    };
    const mockConnection = createMocks(mockGitApi);

    await expect(
      votePullRequest(
        mockConnection as WebApi,
        'test-project',
        'test-repo',
        123,
        {
          pullRequestId: 123,
          vote: 'approved',
        },
      ),
    ).rejects.toThrow('Failed to vote on pull request: API Error');
  });
});
